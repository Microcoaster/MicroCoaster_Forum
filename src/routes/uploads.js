'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const auth = require('../auth');
const { now } = require('../db');

/**
 * Reconnaît le format d'après les premiers octets du fichier, pas d'après ce
 * que le navigateur annonce. Le SVG est exclu : il peut contenir du script.
 */
function sniff(buffer) {
  if (buffer.length < 12) return null;
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  const head = buffer.toString('latin1', 0, 6);
  if (head === 'GIF87a' || head === 'GIF89a') return 'gif';
  return null;
}

module.exports = (db, uploadDir) => {
  const router = express.Router();
  const raw = express.raw({ type: 'image/*', limit: config.maxUploadBytes });

  function store(req) {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw auth.httpError(400, 'upload.invalid');
    const ext = sniff(req.body);
    if (!ext) throw auth.httpError(415, 'upload.invalid');
    const name = `${crypto.randomBytes(12).toString('base64url')}.${ext}`;
    fs.writeFileSync(path.join(uploadDir, name), req.body, { flag: 'wx' });
    db.run(
      'INSERT INTO uploads (user_id, filename, size, created_at) VALUES (?, ?, ?, ?)',
      req.user.id,
      name,
      req.body.length,
      now()
    );
    return name;
  }

  // Image jointe à un message.
  router.post('/api/upload', auth.requireVoice, auth.rateLimit('upload', 30, 3600), raw, (req, res, next) => {
    try {
      const name = store(req);
      res.json({ url: `/uploads/${name}` });
    } catch (err) {
      next(err);
    }
  });

  // Photo de profil : le navigateur l'a déjà recadrée en carré de 256 px.
  router.post('/api/avatar', auth.requireVoice, auth.rateLimit('avatar', 10, 3600), raw, (req, res, next) => {
    try {
      if (Buffer.isBuffer(req.body) && req.body.length > 512 * 1024) throw auth.httpError(413, 'error.too_large');
      const name = store(req);
      const previous = req.user.avatar;
      db.run('UPDATE users SET avatar = ? WHERE id = ?', name, req.user.id);
      if (previous) removeFile(db, uploadDir, previous);
      res.json({ url: `/uploads/${name}` });
    } catch (err) {
      next(err);
    }
  });

  router.post('/settings/avatar/remove', auth.requireUser, (req, res) => {
    if (req.user.avatar) {
      db.run('UPDATE users SET avatar = NULL WHERE id = ?', req.user.id);
      removeFile(db, uploadDir, req.user.avatar);
    }
    res.redirect('/settings');
  });

  return router;
};

function removeFile(db, uploadDir, name) {
  db.run('DELETE FROM uploads WHERE filename = ?', name);
  fs.rm(path.join(uploadDir, path.basename(name)), { force: true }, () => {});
}
