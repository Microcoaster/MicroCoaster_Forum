'use strict';

const crypto = require('node:crypto');
const express = require('express');
const config = require('../config');
const auth = require('../auth');
const { now } = require('../db');

const API = 'https://discord.com/api';
const STATE_COOKIE = 'mc_dstate';
const RESERVED = new Set(['admin', 'administrator', 'moderator', 'support', 'staff', 'microcoaster', 'system']);

/** Pseudo du forum tiré d'un pseudo Discord, rendu unique au besoin. */
function freeUsername(db, wanted) {
  let base = String(wanted || '')
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 20);
  if (base.length < 3) base = `rider_${base}`.slice(0, 20);
  let name = base;
  // Un pseudo réservé à l'équipe est traité comme déjà pris.
  const taken = (value) => RESERVED.has(value.toLowerCase()) || db.get('SELECT 1 AS x FROM users WHERE username = ?', value);
  for (let i = 2; taken(name); i++) {
    name = `${base.slice(0, 20 - String(i).length - 1)}_${i}`;
  }
  return name;
}

/**
 * Connexion par Discord. `fetchImpl` se remplace dans les tests.
 * Un compte importé du Discord porte l'identifiant Discord de son auteur :
 * se connecter avec ce compte Discord le rend à la bonne personne, sans
 * qu'un autre puisse le prendre en s'inscrivant sous le même pseudo.
 */
module.exports = (db, { fetchImpl = fetch, settings = config.discordAuth } = {}) => {
  const router = express.Router();
  const enabled = () => !!(settings.clientId && settings.clientSecret);
  const redirectUri = (req) => `${config.publicUrl || `${req.protocol}://${req.get('host')}`}/auth/discord/callback`;

  router.use((req, res, next) => {
    res.locals.discordLogin = enabled();
    next();
  });

  router.get('/auth/discord', (req, res, next) => {
    if (!enabled()) return next();
    const state = crypto.randomBytes(24).toString('base64url');
    res.cookie(STATE_COOKIE, state, { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, maxAge: 600000, path: '/auth/discord' });
    const query = new URLSearchParams({
      client_id: settings.clientId,
      response_type: 'code',
      scope: 'identify email',
      redirect_uri: redirectUri(req),
      state,
      prompt: 'none',
    });
    res.redirect(`https://discord.com/oauth2/authorize?${query}`);
  });

  router.get('/auth/discord/callback', auth.rateLimit('discord', 20, 600), async (req, res, next) => {
    if (!enabled()) return next();
    const fail = (key) => {
      res.flash('error', key);
      res.redirect(req.user ? '/settings' : '/login');
    };
    try {
      const expected = String(req.cookies[STATE_COOKIE] || '');
      const given = String(req.query.state || '');
      res.clearCookie(STATE_COOKIE, { path: '/auth/discord' });
      const a = Buffer.from(expected);
      const b = Buffer.from(given);
      const same = a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
      if (!same || typeof req.query.code !== 'string') return fail('discord.failed');

      const tokenRes = await fetchImpl(`${API}/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: settings.clientId,
          client_secret: settings.clientSecret,
          grant_type: 'authorization_code',
          code: req.query.code,
          redirect_uri: redirectUri(req),
        }),
      });
      if (!tokenRes.ok) return fail('discord.failed');
      const token = await tokenRes.json();
      const meRes = await fetchImpl(`${API}/users/@me`, { headers: { Authorization: `Bearer ${token.access_token}` } });
      if (!meRes.ok) return fail('discord.failed');
      const me = await meRes.json();
      if (!me || !/^\d{5,25}$/.test(String(me.id))) return fail('discord.failed');
      const discordId = String(me.id);
      const email = me.verified && typeof me.email === 'string' ? me.email.trim().toLowerCase() : '';

      const linked = db.get('SELECT * FROM users WHERE discord_id = ?', discordId);

      // Déjà connecté au forum : on relie ce compte Discord au compte courant.
      if (req.user) {
        if (linked && linked.id !== req.user.id) return fail('discord.already_linked');
        db.run('UPDATE users SET discord_id = ? WHERE id = ?', discordId, req.user.id);
        res.flash('success', 'discord.linked');
        return res.redirect('/settings');
      }

      if (linked) {
        if (linked.banned_until && linked.banned_until > now()) return fail('discord.banned');
        if (linked.password_hash === 'unclaimed' || linked.password_hash === 'locked') {
          // Compte importé : il revient à son auteur. L'adresse factice est
          // remplacée si Discord en fournit une vérifiée et encore libre.
          const free = email && !db.get('SELECT 1 AS x FROM users WHERE email = ? AND id != ?', email, linked.id);
          db.run(
            'UPDATE users SET password_hash = ?, email = ?, last_seen_at = ? WHERE id = ?',
            'discord',
            free ? email : linked.email,
            now(),
            linked.id
          );
          db.run(
            'INSERT INTO mod_log (moderator_id, target_user_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
            null,
            linked.id,
            'claim',
            `${linked.username} (Discord)`,
            now()
          );
          res.flash('success', 'auth.claimed', { name: linked.username });
        }
        auth.createSession(db, res, linked.id);
        return res.redirect('/');
      }

      // Personne de nouveau : un compte est créé, sans mot de passe.
      if (!email) return fail('discord.no_email');
      if (db.get('SELECT 1 AS x FROM users WHERE email = ?', email)) return fail('discord.email_taken');
      const username = freeUsername(db, me.username || me.global_name);
      const id = db.insert(
        `INSERT INTO users (username, email, password_hash, discord_id, lang, created_at, last_seen_at)
         VALUES (?, ?, 'discord', ?, ?, ?, ?)`,
        username,
        email,
        discordId,
        req.lang,
        now(),
        now()
      );
      auth.createSession(db, res, id);
      res.flash('success', 'auth.welcome', { name: username });
      res.redirect('/');
    } catch (err) {
      next(err);
    }
  });

  return router;
};
