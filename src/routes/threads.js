'use strict';

const express = require('express');
const config = require('../config');
const auth = require('../auth');
const forum = require('../forum');
const markdown = require('../markdown');
const { now } = require('../db');

const clean = (value, max) => String(value || '').replace(/\r\n/g, '\n').trim().slice(0, max);

module.exports = (db) => {
  const router = express.Router();
  const httpError = auth.httpError;

  const getForum = (slug) => db.get('SELECT * FROM forums WHERE slug = ?', slug);
  const getThread = (id) => db.get('SELECT * FROM threads WHERE id = ? AND deleted_at IS NULL', parseInt(id, 10) || 0);
  const logAction = (req, targetId, action, detail = '') =>
    db.run(
      'INSERT INTO mod_log (moderator_id, target_user_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
      req.user.id,
      targetId,
      action,
      detail,
      now()
    );
  const getPost = (id) => db.get('SELECT * FROM posts WHERE id = ? AND deleted_at IS NULL', parseInt(id, 10) || 0);

  function validate(req, { withTitle }) {
    const errors = {};
    const title = clean(req.body.title, 200).replace(/\s+/g, ' ');
    const body = clean(req.body.body, config.maxPostLength + 1);
    if (withTitle && (title.length < 4 || title.length > 120)) errors.title = req.t('post.title_length');
    if (body.length < 2) errors.body = req.t('post.body_short');
    if (body.length > config.maxPostLength) errors.body = req.t('post.body_long');
    // L'étiquette « news » marque une annonce officielle : réservée à l'équipe.
    const asked = req.body.label;
    const label = forum.LABELS.includes(asked) && (asked !== 'news' || auth.isStaff(req.user)) ? asked : null;
    return { errors, title, body, label, ok: Object.keys(errors).length === 0 };
  }

  /* ---------- Nouveau sujet ---------- */

  router.get('/f/:slug/new', auth.requireVoice, (req, res, next) => {
    const board = getForum(req.params.slug);
    if (!board) return next();
    if (board.staff_only && !auth.isStaff(req.user)) return next(httpError(403, 'error.forbidden'));
    res.render('thread-form', {
      title: req.t('thread.new'),
      board,
      values: { label: forum.LABELS.includes(req.query.label) ? req.query.label : '' },
      errors: {},
      editing: null,
    });
  });

  router.post('/f/:slug/new', auth.requireVoice, auth.rateLimit('thread', 5, 600, { manual: true }), (req, res, next) => {
    const board = getForum(req.params.slug);
    if (!board) return next();
    if (board.staff_only && !auth.isStaff(req.user)) return next(httpError(403, 'error.forbidden'));
    const input = validate(req, { withTitle: true });
    if (!input.ok) {
      return res.status(400).render('thread-form', {
        title: req.t('thread.new'),
        board,
        values: input,
        errors: input.errors,
        editing: null,
      });
    }
    req.rateHit();
    const thread = forum.createThread(db, { forum: board, user: req.user, ...input });
    res.redirect(forum.threadUrl(thread));
  });

  /* ---------- Lecture d'un sujet ---------- */

  /** Affiche la page d'un sujet ; `values` et `errors` gardent une réponse refusée dans son formulaire. */
  function showThread(req, res, thread, { status = 200, values = {}, errors = {}, last = false } = {}) {
    const canonical = forum.threadUrl(thread);
    if (req.method !== 'GET') req.basePath = canonical;
    const board = db.get(
      `SELECT f.*, c.name_fr AS cat_fr, c.name_en AS cat_en FROM forums f
       JOIN categories c ON c.id = f.category_id WHERE f.id = ?`,
      thread.forum_id
    );
    const total = thread.reply_count + 1;
    const pageCount = Math.max(1, Math.ceil(total / config.postsPerPage));
    let page = last || req.query.page === 'last' ? pageCount : parseInt(req.query.page, 10) || 1;
    page = Math.max(1, Math.min(pageCount, page));

    const posts = db.all(
      `SELECT p.*, u.username, u.role, u.badges, u.avatar, u.title AS user_title, u.post_count, u.reputation,
              u.created_at AS joined_at, u.last_seen_at
       FROM posts p JOIN users u ON u.id = p.user_id
       WHERE p.thread_id = ? AND p.deleted_at IS NULL ORDER BY p.id LIMIT ? OFFSET ?`,
      thread.id,
      config.postsPerPage,
      (page - 1) * config.postsPerPage
    );
    const reactions = forum.reactionsFor(db, posts.map((p) => p.id), req.user && req.user.id);

    let subscribed = false;
    if (req.user) {
      subscribed = !!db.get(
        'SELECT 1 AS x FROM subscriptions WHERE user_id = ? AND thread_id = ?',
        req.user.id,
        thread.id
      );
      if (posts.length > 0 && forum.markRead(db, req.user, thread, posts[posts.length - 1].id)) {
        res.locals.unread = forum.unreadCount(db, req.user.id);
      }
    }
    if (!req.user || req.user.id !== thread.user_id) {
      db.run('UPDATE threads SET view_count = view_count + 1 WHERE id = ?', thread.id);
    }
    const muted = !!(req.user && req.user.muted_until && req.user.muted_until > now());
    res.status(status).render('thread', {
      title: thread.title,
      canonical: canonical + (page > 1 ? `?page=${page}` : ''),
      ogType: 'article',
      description: posts[0] && posts[0].is_first ? markdown.excerpt(posts[0].body, 160) : null,
      thread,
      board,
      posts,
      reactions,
      page,
      pageCount,
      subscribed,
      canReply: !!req.user && !muted && (!thread.locked || auth.isMod(req.user)),
      muted,
      forumsList: auth.isMod(req.user)
        ? db.all('SELECT id, name_fr, name_en FROM forums ORDER BY category_id, position')
        : [],
      liveChannels: `thread=${thread.id}`,
      values,
      errors,
    });
  }

  router.get('/t/:key', (req, res, next) => {
    const thread = getThread(req.params.key);
    if (!thread) return next();
    const canonical = forum.threadUrl(thread);
    if (req.path !== canonical) {
      const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
      return res.redirect(301, canonical + query);
    }
    showThread(req, res, thread);
  });

  router.get('/p/:id', (req, res, next) => {
    const post = getPost(req.params.id);
    const thread = post && getThread(post.thread_id);
    if (!thread) return next();
    res.redirect(forum.postUrl(db, thread, post.id));
  });

  /* ---------- Répondre ---------- */

  router.post('/t/:id/reply', auth.requireVoice, auth.rateLimit('post', 12, 60), (req, res, next) => {
    const thread = getThread(req.params.id);
    if (!thread) return next();
    if (thread.locked && !auth.isMod(req.user)) return next(httpError(403, 'thread.locked_notice'));
    const input = validate(req, { withTitle: false });
    if (!input.ok) {
      // La réponse refusée reste dans la boîte, avec la raison du refus.
      return showThread(req, res, thread, { status: 400, values: { body: input.body }, errors: input.errors, last: true });
    }
    const post = forum.createPost(db, { thread, user: req.user, body: input.body });
    res.redirect(forum.postUrl(db, thread, post.id));
  });

  /* ---------- Modifier, supprimer ---------- */

  function editable(req, post, thread) {
    if (post.user_id === req.user.id) return auth.isMod(req.user) || !thread.locked;
    if (!auth.isMod(req.user)) return false;
    // Un modérateur ne touche pas aux messages d'un rang supérieur au sien.
    const author = db.get('SELECT role FROM users WHERE id = ?', post.user_id);
    return !author || auth.rank(author) <= auth.rank(req.user);
  }

  router.get('/p/:id/edit', auth.requireVoice, (req, res, next) => {
    const post = getPost(req.params.id);
    const thread = post && getThread(post.thread_id);
    if (!thread) return next();
    if (!editable(req, post, thread)) return next(httpError(403, 'error.forbidden'));
    res.render('thread-form', {
      title: req.t('post.edit'),
      board: db.get('SELECT * FROM forums WHERE id = ?', thread.forum_id),
      values: { title: thread.title, body: post.body, label: thread.label || '' },
      errors: {},
      editing: { post, thread },
    });
  });

  router.post('/p/:id/edit', auth.requireVoice, (req, res, next) => {
    const post = getPost(req.params.id);
    const thread = post && getThread(post.thread_id);
    if (!thread) return next();
    if (!editable(req, post, thread)) return next(httpError(403, 'error.forbidden'));
    const input = validate(req, { withTitle: !!post.is_first });
    if (!input.ok) {
      return res.status(400).render('thread-form', {
        title: req.t('post.edit'),
        board: db.get('SELECT * FROM forums WHERE id = ?', thread.forum_id),
        values: input,
        errors: input.errors,
        editing: { post, thread },
      });
    }
    forum.editPost(db, post, thread, input);
    if (post.user_id !== req.user.id) logAction(req, post.user_id, 'edit_post', thread.title);
    res.redirect(forum.postUrl(db, getThread(thread.id), post.id));
  });

  router.post('/p/:id/delete', auth.requireUser, (req, res, next) => {
    const post = getPost(req.params.id);
    const thread = post && getThread(post.thread_id);
    if (!thread) return next();
    if (!editable(req, post, thread)) return next(httpError(403, 'error.forbidden'));
    // La page du message, calculée avant sa disparition ; si elle n'existe plus, la dernière.
    const wasOn = forum.pageOfPost(db, thread.id, post.id);
    forum.deletePost(db, post, thread);
    if (post.user_id !== req.user.id) {
      logAction(req, post.user_id, post.is_first ? 'delete_thread' : 'delete_post', thread.title);
    }
    res.flash('success', post.is_first ? 'thread.deleted' : 'post.deleted');
    if (post.is_first) {
      const board = db.get('SELECT slug FROM forums WHERE id = ?', thread.forum_id);
      return res.redirect(`/f/${board.slug}`);
    }
    const left = db.get('SELECT reply_count FROM threads WHERE id = ?', thread.id).reply_count + 1;
    const page = Math.min(wasOn, Math.max(1, Math.ceil(left / config.postsPerPage)));
    res.redirect(forum.threadUrl(thread) + (page > 1 ? `?page=${page}` : ''));
  });

  /* ---------- Réactions, signalements ---------- */

  router.post('/p/:id/react', auth.requireUser, auth.rateLimit('react', 60, 60), (req, res, next) => {
    const post = getPost(req.params.id);
    // Un message d'un sujet supprimé ne reçoit plus de réaction.
    if (!post || !getThread(post.thread_id)) return next();
    const emoji = String(req.body.emoji || '');
    if (!forum.REACTIONS.includes(emoji)) return next(httpError(400, 'error.bad_request'));
    res.json({ reactions: forum.toggleReaction(db, post, req.user, emoji) });
  });

  router.post('/p/:id/report', auth.requireUser, auth.rateLimit('report', 10, 3600), (req, res, next) => {
    const post = getPost(req.params.id);
    const thread = post && getThread(post.thread_id);
    if (!thread) return next();
    if (post.user_id === req.user.id) return next(httpError(400, 'report.own'));
    const reason = clean(req.body.reason, 500);
    if (reason.length < 3) {
      res.flash('error', 'report.reason_required');
      return res.redirect(forum.postUrl(db, thread, post.id));
    }
    const already = db.get(
      `SELECT 1 AS x FROM reports WHERE post_id = ? AND reporter_id = ? AND status = 'open'`,
      post.id,
      req.user.id
    );
    if (!already) {
      db.run(
        'INSERT INTO reports (post_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?)',
        post.id,
        req.user.id,
        reason,
        now()
      );
    }
    res.flash('success', 'report.sent');
    res.redirect(forum.postUrl(db, thread, post.id));
  });

  /* ---------- Actions sur le sujet ---------- */

  router.post('/t/:id/subscribe', auth.requireUser, (req, res, next) => {
    const thread = getThread(req.params.id);
    if (!thread) return next();
    const removed = db.run(
      'DELETE FROM subscriptions WHERE user_id = ? AND thread_id = ?',
      req.user.id,
      thread.id
    ).changes;
    if (!Number(removed)) {
      db.run('INSERT INTO subscriptions (user_id, thread_id) VALUES (?, ?)', req.user.id, thread.id);
    }
    res.redirect(forum.threadUrl(thread));
  });

  // Résolu : l'auteur du sujet (ou la modération) désigne la réponse qui l'a aidé.
  router.post('/t/:id/solve', auth.requireUser, (req, res, next) => {
    const thread = getThread(req.params.id);
    if (!thread) return next();
    if (thread.user_id !== req.user.id && !auth.isMod(req.user)) return next(httpError(403, 'error.forbidden'));
    const postId = parseInt(req.body.post_id, 10) || 0;
    // Retirer ou changer la solution retire aussi l'alerte « marqué comme solution ».
    const dropAlert = () =>
      thread.solved_post_id &&
      db.run(`DELETE FROM notifications WHERE type = 'solved' AND thread_id = ? AND post_id = ?`, thread.id, thread.solved_post_id);
    if (!postId || thread.solved_post_id === postId) {
      db.run('UPDATE threads SET solved_post_id = NULL WHERE id = ?', thread.id);
      dropAlert();
      return res.redirect(forum.threadUrl(thread));
    }
    const post = getPost(postId);
    if (!post || post.thread_id !== thread.id) return next(httpError(400, 'error.bad_request'));
    dropAlert();
    db.run('UPDATE threads SET solved_post_id = ? WHERE id = ?', post.id, thread.id);
    forum.notify(db, post.user_id, { type: 'solved', actorId: req.user.id, threadId: thread.id, postId: post.id });
    res.redirect(forum.postUrl(db, thread, post.id));
  });

  const modAction = (name, apply) =>
    router.post(`/t/:id/${name}`, auth.requireRole(auth.isMod), (req, res, next) => {
      const thread = getThread(req.params.id);
      if (!thread) return next();
      const detail = apply(thread, req);
      if (detail === false) return next(httpError(400, 'error.bad_request'));
      logAction(req, thread.user_id, name, typeof detail === 'string' ? `${thread.title} · ${detail}` : thread.title);
      res.redirect(forum.threadUrl(thread));
    });

  modAction('pin', (thread) => {
    db.run('UPDATE threads SET pinned = 1 - pinned WHERE id = ?', thread.id);
    return thread.pinned ? 'unpinned' : 'pinned';
  });
  modAction('lock', (thread) => {
    db.run('UPDATE threads SET locked = 1 - locked WHERE id = ?', thread.id);
    return thread.locked ? 'unlocked' : 'locked';
  });
  modAction('move', (thread, req) => {
    const target = db.get('SELECT id, name_en FROM forums WHERE id = ?', parseInt(req.body.forum_id, 10) || 0);
    if (!target) return false;
    const source = db.get('SELECT name_en FROM forums WHERE id = ?', thread.forum_id);
    if (target.id !== thread.forum_id) forum.moveThread(db, thread, target.id);
    return `${source ? source.name_en : thread.forum_id} → ${target.name_en}`;
  });

  /* ---------- Aperçu du Markdown ---------- */

  router.post('/api/preview', auth.requireUser, auth.rateLimit('preview', 60, 60), (req, res) => {
    res.json({ html: forum.renderBody(db, clean(req.body.body, config.maxPostLength)).html });
  });

  return router;
};
