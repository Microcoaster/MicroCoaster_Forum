'use strict';

const express = require('express');
const config = require('../config');
const auth = require('../auth');
const i18n = require('../i18n');
const { now } = require('../db');

const USERNAME = /^[A-Za-z0-9_-]{3,20}$/;
// Sans ambiguïté : chaque caractère n'a qu'une façon d'être lu, donc pas de
// retour en arrière coûteux sur une saisie piégée. La longueur est contrôlée avant.
const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[^\s@.]{2,}$/;
const RESERVED = new Set(['admin', 'administrator', 'moderator', 'support', 'staff', 'microcoaster', 'system']);
// Hachage factice : vérifier un mot de passe prend le même temps que le compte existe ou non.
const DUMMY = auth.hashPassword('microcoaster-dummy-password');

/** N'accepte qu'un chemin interne comme destination après connexion. */
const safeNext = (value) => (typeof value === 'string' && /^\/(?![/\\])/.test(value) ? value : '/');

module.exports = (db) => {
  const router = express.Router();

  router.get('/login', (req, res) => {
    if (req.user) return res.redirect('/');
    res.render('login', { title: req.t('auth.login'), next: safeNext(req.query.next), values: {}, error: null, notice: req.query.next ? req.t('error.login_required') : null });
  });

  router.post(
    '/login',
    // Par adresse, tous comptes confondus : freine les essais répartis sur de nombreux pseudos.
    auth.rateLimit('login-ip', 40, 600, { manual: true, ipOnly: true, sticky: true }),
    auth.rateLimit('login', 10, 600, { manual: true, by: (req) => String((req.body && req.body.login) || '').trim() }),
    async (req, res, next) => {
    try {
      const login = String(req.body.login || '').trim();
      const password = String(req.body.password || '');
      const row = db.get('SELECT * FROM users WHERE email = ?1 OR username = ?1', login);
      const ok = await auth.verifyPassword(password, row ? row.password_hash : await DUMMY);
      const fail = (key, params, status = 401) =>
        res.status(status).render('login', {
          notice: null,
          title: req.t('auth.login'),
          next: safeNext(req.body.next),
          values: { login },
          error: req.t(key, params),
        });
      if (!row || !ok) {
        req.rateHit();
        return fail('auth.bad_credentials');
      }
      if (row.banned_until && row.banned_until > now()) {
        return fail('auth.banned', {
          until: res.locals.fullDate(row.banned_until),
          reason: row.sanction_reason || '—',
        }, 403);
      }
      req.rateClear();
      // Se reconnecter ferme la session que ce navigateur avait déjà.
      if (req.sessionId) db.run('DELETE FROM sessions WHERE id = ?', req.sessionId);
      auth.createSession(db, res, row.id);
      res.redirect(safeNext(req.body.next));
    } catch (err) {
      next(err);
    }
    }
  );

  router.get('/register', (req, res) => {
    if (req.user) return res.redirect('/');
    res.render('register', { title: req.t('auth.register'), values: {}, errors: {} });
  });

  // Les essais refusés comptent aussi, dans une limite plus large : elle borne
  // les envois répétés et le test d'adresses déjà inscrites.
  router.post('/register', auth.rateLimit('register-try', 30, 3600, { ipOnly: true }), auth.rateLimit('register', 5, 3600, { manual: true }), async (req, res, next) => {
    try {
      const username = String(req.body.username || '').trim();
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      const errors = {};
      if (!USERNAME.test(username) || RESERVED.has(username.toLowerCase())) {
        errors.username = req.t('auth.username_invalid');
      }
      // Un compte importé de Discord attend son propriétaire. Un pseudo ne prouve
      // rien : il ne revient que par la connexion Discord ou par une fusion faite
      // par un administrateur, jamais par une simple inscription.
      const existing = db.get('SELECT id, password_hash, role FROM users WHERE username = ?', username);
      if (existing && existing.password_hash === 'unclaimed' && !errors.username) {
        errors.username = req.t(res.locals.discordLogin ? 'discord.claim_with_discord' : 'discord.claim_ask_team');
      }
      if (existing && !errors.username) errors.username = req.t('auth.username_taken');
      if (!errors.username && db.get('SELECT 1 AS x FROM users WHERE lower(display_name) = lower(?)', username)) errors.username = req.t('auth.username_taken');
      if (email.length > 254 || !EMAIL.test(email)) errors.email = req.t('auth.email_invalid');
      else if (db.get('SELECT 1 AS x FROM users WHERE email = ? AND id IS NOT ?', email, null)) errors.email = req.t('auth.email_taken');
      if (password.length < 8 || password.length > 200) errors.password = req.t('auth.password_short');
      if (!req.body.rules) errors.rules = req.t('auth.rules_required');
      // Champ invisible : seul un robot le remplit.
      if (req.body.website) return res.redirect('/');

      if (Object.keys(errors).length > 0) {
        return res.status(400).render('register', {
          title: req.t('auth.register'),
          values: { username, email },
          errors,
        });
      }
      // L'adresse n'étant pas vérifiée, elle ne donne le rôle qu'une seule
      // fois : tant qu'aucun administrateur n'existe.
      const noAdmin = !db.get("SELECT 1 AS x FROM users WHERE role = 'admin' LIMIT 1");
      const role = config.adminEmail && email === config.adminEmail && noAdmin ? 'admin' : 'member';
      const id = db.insert(
        `INSERT INTO users (username, email, password_hash, role, lang, created_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        username,
        email,
        await auth.hashPassword(password),
        role,
        req.lang,
        now(),
        now()
      );
      req.rateHit();
      auth.createSession(db, res, id);
      res.redirect('/');
    } catch (err) {
      next(err);
    }
  });

  /* ---------- Lien d'accès à un compte importé ---------- */

  const accessLink = (value) =>
    db.get(
      `SELECT l.token_hash, u.id, u.username, u.password_hash FROM access_links l JOIN users u ON u.id = l.user_id
       WHERE l.token_hash = ? AND l.expires_at > ? AND u.password_hash IN ('unclaimed', 'locked')`,
      auth.sha(String(value || '').slice(0, 100)),
      now()
    );
  const accessPage = (req, res, link, values = {}, errors = {}) =>
    res.render('access', { title: req.t('access.title'), link, action: req.path, values, errors });
  const accessGone = (req, res) =>
    res.status(404).render('error', { title: req.t('access.expired'), status: 404, message: req.t('access.expired') });

  router.get('/access/:token', auth.rateLimit('access', 30, 600, { ipOnly: true }), (req, res) => {
    const link = accessLink(req.params.token);
    if (!link) return accessGone(req, res);
    // L'adresse contient le jeton : elle ne doit ni rester en cache ni partir dans un Referer.
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    accessPage(req, res, link);
  });

  router.post('/access/:token', auth.rateLimit('access', 30, 600, { ipOnly: true }), async (req, res, next) => {
    try {
      const link = accessLink(req.params.token);
      if (!link) return accessGone(req, res);
      res.set('Cache-Control', 'no-store');
      res.set('Referrer-Policy', 'no-referrer');
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      const errors = {};
      if (email.length > 254 || !EMAIL.test(email)) errors.email = req.t('auth.email_invalid');
      else if (db.get('SELECT 1 AS x FROM users WHERE email = ? AND id <> ?', email, link.id)) errors.email = req.t('auth.email_taken');
      if (password.length < 8 || password.length > 200) errors.password = req.t('auth.password_short');
      if (Object.keys(errors).length > 0) return accessPage(req, res.status(400), link, { email }, errors);
      const hash = await auth.hashPassword(password);
      // Le lien est consommé dans la même transaction : deux envois simultanés
      // ne peuvent pas fixer deux mots de passe.
      let used = false;
      db.tx(() => {
        used = db.run('DELETE FROM access_links WHERE token_hash = ?', link.token_hash).changes > 0;
        if (!used) return;
        db.run('DELETE FROM access_links WHERE user_id = ?', link.id);
        db.run('UPDATE users SET password_hash = ?, email = ?, last_seen_at = ? WHERE id = ?', hash, email, now(), link.id);
        db.run('DELETE FROM sessions WHERE user_id = ?', link.id);
        db.run('INSERT INTO mod_log (moderator_id, target_user_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)', link.id, link.id, 'access_used', '', now());
      });
      if (!used) return accessGone(req, res);
      if (req.sessionId) db.run('DELETE FROM sessions WHERE id = ?', req.sessionId);
      auth.createSession(db, res, link.id);
      res.redirect('/settings');
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', (req, res) => {
    auth.destroySession(db, req, res);
    res.redirect('/');
  });

  router.post('/lang', (req, res) => {
    const lang = i18n.LANGS.includes(req.body.lang) ? req.body.lang : 'en';
    res.cookie('lang', lang, { sameSite: 'lax', path: '/', maxAge: 365 * 86400 * 1000, secure: config.cookieSecure });
    if (req.user) db.run('UPDATE users SET lang = ? WHERE id = ?', lang, req.user.id);
    res.redirect(safeNext(req.body.next));
  });

  return router;
};
