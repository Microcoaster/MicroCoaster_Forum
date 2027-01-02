'use strict';

const express = require('express');
const view = require('../view');
const auth = require('../auth');
const forum = require('../forum');
const i18n = require('../i18n');
const markdown = require('../markdown');
const { now } = require('../db');

const clean = (value, max) => String(value || '').trim().slice(0, max);

// Nom affiché : lettres, chiffres, espaces et quelques signes, de 2 à 30 caractères.
const DISPLAY_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._'-]{1,29}$/u;
// Même règle qu'à l'inscription : sans retour en arrière coûteux, longueur contrôlée avant.
const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[^\s@.]{2,}$/;
const RESERVED = new Set(['admin', 'administrator', 'moderator', 'support', 'staff', 'microcoaster', 'system']);

module.exports = (db) => {
  const router = express.Router();

  router.get('/members', (req, res) => {
    const q = clean(req.query.q, 30);
    const sort = ['posts', 'reputation', 'new'].includes(req.query.sort) ? req.query.sort : 'active';
    const order = {
      active: 'last_seen_at DESC',
      posts: 'post_count DESC, id',
      reputation: 'reputation DESC, id',
      new: 'id DESC',
    }[sort];
    const perPage = 36;
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
    // L'équipe est dans la liste avec tout le monde : elle est déjà présentée sur l'accueil.
    const who = '';
    const total = db.get(`SELECT COUNT(*) AS n FROM users WHERE username LIKE ? ESCAPE '\\' ${who}`, like).n;
    const pageCount = Math.max(1, Math.ceil(total / perPage));
    const page = Math.min(Math.max(1, parseInt(req.query.page, 10) || 1), pageCount);
    const fields = 'username, role, badges, avatar, title, post_count, reputation, created_at, last_seen_at';
    const rows = db.all(
      `SELECT ${fields} FROM users WHERE username LIKE ? ESCAPE '\\' ${who} ORDER BY ${order} LIMIT ? OFFSET ?`,
      like,
      perPage,
      (page - 1) * perPage
    );
    const team = [];
    res.render('members', {
      title: req.t('nav.members'),
      nav: 'members',
      members: rows,
      team,
      total,
      pageCount,
      page,
      q,
      sort,
      onlineSince: now() - 600,
    });
  });

  router.get('/u/:username', (req, res, next) => {
    const profile = db.get(
      `SELECT id, username, role, badges, avatar, cover, title, bio, location, post_count, thread_count, reputation,
              created_at, last_seen_at, banned_until, muted_until, sanction_reason,
              display_name, (password_hash = 'unclaimed') AS unclaimed,
              (password_hash IN ('unclaimed', 'locked')) AS no_password
       FROM users WHERE username = ?`,
      req.params.username
    );
    if (!profile) return next();
    const posts = db.all(
      `SELECT p.id, p.body, p.created_at, p.is_first, t.id AS thread_id, t.slug, t.title, t.label, t.solved_post_id
       FROM posts p JOIN threads t ON t.id = p.thread_id
       WHERE p.user_id = ? AND p.deleted_at IS NULL AND t.deleted_at IS NULL
       ORDER BY p.id DESC LIMIT 15`,
      profile.id
    );
    res.render('profile', {
      canSanction: auth.rank(req.user) > auth.rank(profile),
      title: profile.username,
      profile,
      bioHtml: profile.bio ? forum.renderBody(db, profile.bio).html : '',
      posts: posts.map((p) => ({ ...p, excerpt: markdown.excerpt(p.body, 200) })),
      // Se désigner soi-même comme solution ne fait pas gagner de point de solution.
      solved: db.get(
        `SELECT COUNT(*) AS n FROM threads t JOIN posts p ON p.id = t.solved_post_id
         WHERE p.user_id = ? AND t.deleted_at IS NULL AND p.user_id <> t.user_id`,
        profile.id
      ).n,
      online: profile.last_seen_at > now() - 600,
      history: auth.isMod(req.user)
        ? db.all(
            `SELECT m.*, u.username AS moderator FROM mod_log m LEFT JOIN users u ON u.id = m.moderator_id
             WHERE m.target_user_id = ? ORDER BY m.id DESC LIMIT 10`,
            profile.id
          )
        : [],
    });
  });

  /* ---------- Réglages du compte ---------- */

  const renderSettings = (req, res, extra = {}) =>
    res.status(extra.errors ? 400 : 200).render('settings', {
      title: req.t('settings.title'),
      values: req.user,
      errors: {},
      ...extra,
    });

  router.get('/settings', auth.requireUser, (req, res) => renderSettings(req, res));

  router.post('/settings', auth.requireUser, (req, res) => {
    const lang = i18n.LANGS.includes(req.body.lang) ? req.body.lang : req.user.lang;
    // Le nom affiché ne doit pas faire passer son auteur pour quelqu'un d'autre :
    // ni le pseudo ni le nom affiché d'un autre compte, ni un nom réservé à l'équipe.
    const display = clean(req.body.display_name, 40).replace(/\s+/g, ' ');
    if (display && display !== (req.user.display_name || '')) {
      const bad =
        !DISPLAY_NAME.test(display) ||
        RESERVED.has(display.toLowerCase()) ||
        db.get(
          'SELECT 1 AS x FROM users WHERE id <> ?1 AND (lower(username) = lower(?2) OR lower(display_name) = lower(?2))',
          req.user.id,
          display
        );
      if (bad) {
        return renderSettings(req, res, {
          values: { ...req.user, ...req.body, display_name: display },
          errors: { display_name: req.t(DISPLAY_NAME.test(display) ? 'settings.display_taken' : 'settings.display_invalid') },
        });
      }
    }
    // Un membre réduit au silence ne publie pas non plus par son profil.
    const muted = req.user.muted_until && req.user.muted_until > now();
    db.run(
      'UPDATE users SET display_name = ?, title = ?, location = ?, bio = ?, lang = ?, cover = ? WHERE id = ?',
      display || null,
      muted ? req.user.title : clean(req.body.title, 40),
      muted ? req.user.location : clean(req.body.location, 40),
      muted ? req.user.bio : clean(req.body.bio, 1000),
      lang,
      view.COVER_CHOICES.includes(req.body.cover) ? req.body.cover : null,
      req.user.id
    );
    if (req.app.locals.resetTones) req.app.locals.resetTones();
    res.redirect('/settings');
  });

  router.post('/settings/password', auth.requireUser, auth.rateLimit('password', 8, 600), async (req, res, next) => {
    try {
      const row = db.get('SELECT password_hash FROM users WHERE id = ?', req.user.id);
      const next_ = String(req.body.new_password || '');
      const errors = {};
      if (!(await auth.verifyPassword(String(req.body.current_password || ''), row.password_hash))) {
        errors.current_password = req.t('settings.wrong_password');
      }
      if (next_.length < 8 || next_.length > 200) errors.new_password = req.t('auth.password_short');
      if (Object.keys(errors).length > 0) return renderSettings(req, res, { errors });
      db.run('UPDATE users SET password_hash = ? WHERE id = ?', await auth.hashPassword(next_), req.user.id);
      // Les autres appareils sont déconnectés ; celui-ci reste ouvert.
      auth.destroyUserSessions(db, req.user.id, req.sessionId);
      res.redirect('/settings');
    } catch (err) {
      next(err);
    }
  });

  // Changer d'adresse demande le mot de passe actuel : une session laissée
  // ouverte ne suffit pas à détourner le compte.
  router.post('/settings/email', auth.requireUser, auth.rateLimit('email', 8, 600), async (req, res, next) => {
    try {
      const email = String(req.body.email || '').trim().toLowerCase();
      const row = db.get('SELECT password_hash FROM users WHERE id = ?', req.user.id);
      const errors = {};
      if (email.length > 254 || !EMAIL.test(email)) errors.email = req.t('auth.email_invalid');
      else if (db.get('SELECT 1 AS x FROM users WHERE email = ? AND id <> ?', email, req.user.id)) errors.email = req.t('auth.email_taken');
      if (!(await auth.verifyPassword(String(req.body.email_password || ''), row.password_hash))) {
        errors.email_password = req.t('settings.wrong_password');
      }
      if (Object.keys(errors).length > 0) return renderSettings(req, res, { errors, newEmail: email });
      db.run('UPDATE users SET email = ? WHERE id = ?', email, req.user.id);
      res.redirect('/settings');
    } catch (err) {
      next(err);
    }
  });

  /* ---------- Notifications ---------- */

  router.get('/notifications', auth.requireUser, (req, res) => {
    const items = db.all(
      `SELECT n.*, a.username AS actor, a.role AS actor_role, a.avatar AS actor_avatar,
              t.title AS thread_title, t.slug AS thread_slug, k.subject AS ticket_subject
       FROM notifications n
       LEFT JOIN users a ON a.id = n.actor_id
       LEFT JOIN threads t ON t.id = n.thread_id
       LEFT JOIN tickets k ON k.id = n.ticket_id
       WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 60`,
      req.user.id
    );
    res.render('notifications', { title: req.t('nav.notifications'), items });
  });

  router.post('/notifications/read', auth.requireUser, (req, res) => {
    db.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', now(), req.user.id);
    res.redirect('/notifications');
  });

  // Ouvre une notification : la marque lue puis conduit à sa cible.
  router.get('/notifications/:id', auth.requireUser, (req, res, next) => {
    const item = db.get(
      'SELECT * FROM notifications WHERE id = ? AND user_id = ?',
      parseInt(req.params.id, 10) || 0,
      req.user.id
    );
    if (!item) return next();
    db.run('UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ?', now(), item.id);
    if (item.ticket_id) return res.redirect(`/tickets/${item.ticket_id}`);
    const thread = item.thread_id && db.get('SELECT * FROM threads WHERE id = ?', item.thread_id);
    if (!thread || thread.deleted_at) {
      res.flash('info', 'notif.gone');
      return res.redirect('/notifications');
    }
    res.redirect(item.post_id ? forum.postUrl(db, thread, item.post_id) : forum.threadUrl(thread));
  });

  // Suggestions de pseudos pour les mentions.
  router.get('/api/users', auth.requireUser, auth.rateLimit('suggest', 120, 60), (req, res) => {
    const q = clean(req.query.q, 20).replace(/[^A-Za-z0-9_-]/g, '');
    if (!q) return res.json([]);
    res.json(
      db.all(
        `SELECT username, role FROM users WHERE username LIKE ? ORDER BY last_seen_at DESC LIMIT 6`,
        `${q}%`
      )
    );
  });

  return router;
};
