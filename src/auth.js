'use strict';

const crypto = require('crypto');
const config = require('./config');
const { now } = require('./db');

const COOKIE = 'mcf_sid';
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/* ---------- Mots de passe ---------- */

function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16);
    crypto.scrypt(password, salt, 64, SCRYPT, (err, key) => {
      if (err) return reject(err);
      resolve(`scrypt$${salt.toString('base64')}$${key.toString('base64')}`);
    });
  });
}

function verifyPassword(password, stored) {
  return new Promise((resolve) => {
    const [scheme, salt, hash] = String(stored).split('$');
    if (scheme !== 'scrypt' || !salt || !hash) return resolve(false);
    const expected = Buffer.from(hash, 'base64');
    crypto.scrypt(password, Buffer.from(salt, 'base64'), expected.length, SCRYPT, (err, key) => {
      resolve(!err && crypto.timingSafeEqual(key, expected));
    });
  });
}

/* ---------- Rôles ---------- */

const RANK = { member: 0, premium: 0, support: 1, moderator: 2, admin: 3 };
const ROLES = Object.keys(RANK);
const rank = (user) => (user ? RANK[user.role] || 0 : -1);
const isStaff = (user) => rank(user) >= 1;
const isMod = (user) => rank(user) >= 2;
const isAdmin = (user) => rank(user) >= 3;

/* ---------- Sessions ---------- */

const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');
const token = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    if (!(key in out)) {
      try {
        out[key] = decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        /* cookie illisible : on l'ignore */
      }
    }
  }
  return out;
}

function cookieOptions(maxAgeSeconds) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    path: '/',
    maxAge: maxAgeSeconds * 1000,
  };
}

function createSession(db, res, userId) {
  const sid = token();
  const ttl = config.sessionDays * 86400;
  db.run(
    'INSERT INTO sessions (id, user_id, csrf, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    sha(sid),
    userId,
    token(24),
    now(),
    now() + ttl
  );
  res.cookie(COOKIE, sid, cookieOptions(ttl));
}

function destroySession(db, req, res) {
  if (req.sessionId) db.run('DELETE FROM sessions WHERE id = ?', req.sessionId);
  res.clearCookie(COOKIE, { path: '/' });
}

/** Ferme toutes les sessions d'un compte (changement de mot de passe, bannissement). */
function destroyUserSessions(db, userId, exceptId = '') {
  db.run('DELETE FROM sessions WHERE user_id = ? AND id <> ?', userId, exceptId);
}

/**
 * Charge l'utilisateur courant. La date de dernière visite n'est écrite
 * qu'une fois par minute pour ne pas transformer chaque lecture en écriture.
 */
function sessionMiddleware(db) {
  return (req, res, next) => {
    req.cookies = parseCookies(req.headers.cookie);
    req.user = null;
    const sid = req.cookies[COOKIE];
    if (sid) {
      const id = sha(sid);
      const t = now();
      const row = db.get(
        `SELECT s.csrf, s.expires_at, u.* FROM sessions s
         JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
        id
      );
      if (row && row.expires_at > t) {
        if (row.banned_until && row.banned_until > t) {
          db.run('DELETE FROM sessions WHERE id = ?', id);
        } else {
          req.sessionId = id;
          req.csrf = row.csrf;
          delete row.password_hash;
          delete row.csrf;
          req.user = row;
          if (t - row.last_seen_at > 60) {
            db.run('UPDATE users SET last_seen_at = ? WHERE id = ?', t, row.id);
            row.last_seen_at = t;
          }
        }
      } else if (row) {
        db.run('DELETE FROM sessions WHERE id = ?', id);
      }
    }
    next();
  };
}

/* ---------- Protection des requêtes d'écriture ---------- */

/**
 * Deux barrières : l'origine de la requête doit être celle du forum, et,
 * pour un membre connecté, le jeton de session doit accompagner la demande.
 */
function csrfMiddleware(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin = req.headers.origin || req.headers.referer;
  if (origin) {
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      host = null;
    }
    const expected = config.publicUrl ? new URL(config.publicUrl).host : req.headers.host;
    if (host !== expected) return next(httpError(403, 'error.csrf'));
  }
  if (req.user) {
    const sent = req.headers['x-csrf-token'] || (req.body && req.body._csrf);
    const a = Buffer.from(String(sent || ''));
    const b = Buffer.from(req.csrf);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return next(httpError(403, 'error.csrf'));
    }
  }
  next();
}

function httpError(status, key, params) {
  const err = new Error(key);
  err.status = status;
  err.key = key;
  err.params = params;
  return err;
}

/* ---------- Gardes de route ---------- */

function requireUser(req, res, next) {
  if (req.user) return next();
  if (req.method === 'GET' && !req.xhr && !req.path.startsWith('/api/')) {
    return res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));
  }
  next(httpError(401, 'error.login_required'));
}

const requireRole = (check) => (req, res, next) => {
  if (!req.user) return requireUser(req, res, next);
  if (!check(req.user)) return next(httpError(403, 'error.forbidden'));
  next();
};

/** Refuse l'écriture à un membre réduit au silence. */
function requireVoice(req, res, next) {
  if (!req.user) return requireUser(req, res, next);
  if (req.user.muted_until && req.user.muted_until > now()) {
    return next(httpError(403, 'error.muted'));
  }
  next();
}

/* ---------- Limitation de débit, en mémoire ---------- */

const buckets = new Map();
setInterval(() => {
  const t = Date.now();
  for (const [key, bucket] of buckets) if (bucket.reset < t) buckets.delete(key);
}, 60000).unref();

/** `max` actions par fenêtre de `windowSeconds`, par membre ou par adresse. */
/**
 * `max` actions par fenêtre de `windowSeconds`, par membre ou par adresse.
 * Avec `manual`, la requête n'est pas comptée d'office : la route appelle
 * `req.rateHit()` pour ce qui doit l'être (un échec de connexion, un sujet
 * réellement créé) et `req.rateClear()` pour remettre le compteur à zéro.
 * `by` ajoute un élément à la clé, par exemple l'identifiant saisi.
 */
const rateLimit = (name, max, windowSeconds, { manual = false, by = null } = {}) => (req, res, next) => {
  req.rateHit = req.rateClear = () => {};
  if (process.env.NODE_ENV === 'test') return next();
  const extra = by ? `:${String(by(req) || '').toLowerCase().slice(0, 80)}` : '';
  const key = `${name}:${req.user ? 'u' + req.user.id : req.ip}${extra}`;
  const t = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || bucket.reset < t) {
    bucket = { count: 0, reset: t + windowSeconds * 1000 };
    buckets.set(key, bucket);
  }
  if (manual ? bucket.count >= max : ++bucket.count > max) {
    const wait = Math.ceil((bucket.reset - t) / 1000);
    res.set('Retry-After', String(wait));
    res.locals.retryMinutes = Math.max(1, Math.ceil(wait / 60));
    return next(httpError(429, 'error.rate_limit'));
  }
  req.rateHit = () => { bucket.count += 1; };
  req.rateClear = () => buckets.delete(key);
  next();
};

module.exports = {
  hashPassword,
  verifyPassword,
  ROLES,
  rank,
  isStaff,
  isMod,
  isAdmin,
  createSession,
  destroySession,
  destroyUserSessions,
  sessionMiddleware,
  csrfMiddleware,
  httpError,
  requireUser,
  requireRole,
  requireVoice,
  rateLimit,
  cookieOptions,
};
