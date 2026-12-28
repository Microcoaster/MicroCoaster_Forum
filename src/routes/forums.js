'use strict';

const express = require('express');
const config = require('../config');
const auth = require('../auth');
const forum = require('../forum');
const live = require('../live');
const markdown = require('../markdown');
const { now } = require('../db');

const pageNumber = (value) => Math.max(1, Math.min(100000, parseInt(value, 10) || 1));

module.exports = (db) => {
  const router = express.Router();

  /** Catégories et forums, avec le dernier sujet actif de chacun. */
  function loadBoard() {
    const forums = db.all(
      `SELECT f.*, t.id AS lt_id, t.slug AS lt_slug, t.title AS lt_title, t.last_post_at AS lt_at,
              u.username AS lt_user, u.role AS lt_role, u.avatar AS lt_avatar
       FROM forums f
       LEFT JOIN threads t ON t.id = f.last_thread_id AND t.deleted_at IS NULL
       LEFT JOIN users u ON u.id = t.last_post_user_id
       ORDER BY f.position, f.id`
    );
    return db.all('SELECT * FROM categories ORDER BY position, id').map((category) => ({
      ...category,
      forums: forums.filter((f) => f.category_id === category.id),
    }));
  }

  router.get('/', (req, res) => {
    const board = loadBoard();
    // Forums où il reste du non-lu, en une requête.
    const fresh = new Set();
    if (req.user) {
      for (const row of db.all(
        `SELECT DISTINCT t.forum_id FROM threads t
         LEFT JOIN thread_reads r ON r.thread_id = t.id AND r.user_id = ?1
         WHERE t.deleted_at IS NULL AND t.last_post_at > ?2
           AND (r.last_post_id IS NULL OR r.last_post_id < t.last_post_id)`,
        req.user.id,
        Math.max(req.user.read_all_at, now() - 30 * 86400)
      )) {
        fresh.add(row.forum_id);
      }
    }
    res.render('index', {
      nav: 'home',
      board,
      fresh,
      latest: forum.listThreads(db, req.user, { limit: 6 }),
      stats: forum.stats(db),
      online: forum.onlineUsers(db),
      staff: db.all(
        `SELECT username, role, avatar, title, badges FROM users WHERE role IN ('admin', 'moderator', 'support')
         ORDER BY CASE WHEN ',' || badges || ',' LIKE '%,founder,%' THEN 0 WHEN ',' || badges || ',' LIKE '%,management,%' THEN 1 ELSE 2 END,
                  CASE role WHEN 'admin' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, id LIMIT 12`
      ),
      liveChannels: '',
    });
  });

  router.get('/f/:slug', (req, res, next) => {
    const board = db.get(
      `SELECT f.*, c.name_fr AS cat_fr, c.name_en AS cat_en FROM forums f
       JOIN categories c ON c.id = f.category_id WHERE f.slug = ?`,
      req.params.slug
    );
    if (!board) return next();
    const label = forum.LABELS.includes(req.query.label) ? req.query.label : null;
    const sort = ['new', 'top', 'unanswered'].includes(req.query.sort) ? req.query.sort : 'active';
    const order = {
      active: 't.pinned DESC, t.last_post_at DESC',
      new: 't.pinned DESC, t.created_at DESC',
      top: 't.pinned DESC, t.reply_count DESC, t.last_post_at DESC',
      unanswered: 't.created_at DESC',
    }[sort];
    let where = 't.forum_id = ?5';
    const params = [board.id];
    if (label) {
      where += ' AND t.label = ?6';
      params.push(label);
    }
    if (sort === 'unanswered') where += ' AND t.reply_count = 0';
    const total = db.get(
      `SELECT COUNT(*) AS n FROM threads t WHERE t.deleted_at IS NULL AND ${where.replace('?5', '?1').replace('?6', '?2')}`,
      ...params
    ).n;
    // Une page au-delà de la dernière ramène à la dernière, pas à une liste vide.
    const pageCount = Math.max(1, Math.ceil(total / config.threadsPerPage));
    const page = Math.min(pageNumber(req.query.page), pageCount);
    res.render('forum', {
      title: res.locals.loc(board, 'name'),
      // Chaque forum a son propre extrait dans les moteurs de recherche.
      description: `${res.locals.loc(board, 'name')} · ${res.locals.loc(board, 'desc')}`.slice(0, 200),
      board,
      threads: forum.listThreads(db, req.user, {
        where,
        params,
        order,
        offset: (page - 1) * config.threadsPerPage,
      }),
      page,
      pageCount,
      total,
      label,
      sort,
      canPost: !!req.user && (!board.staff_only || auth.isStaff(req.user)),
    });
  });

  // Ancienne adresse courante sur d'autres forums : elle mène à l'activité récente.
  router.get('/latest', (req, res) => res.redirect(301, '/recent'));

  router.get('/recent', (req, res) => {
    let page = pageNumber(req.query.page);
    const onlyUnread = req.query.filter === 'unread' && req.user;
    const onlyFollowed = req.query.filter === 'followed' && req.user;
    const where = onlyUnread
      ? `t.last_post_at > ?2 AND (r.last_post_id IS NULL OR r.last_post_id < t.last_post_id)`
      : onlyFollowed
        ? `t.id IN (SELECT thread_id FROM subscriptions WHERE user_id = ${Number(req.user.id)})`
        : '1';
    const list = () =>
      forum.listThreads(db, req.user, {
        where,
        offset: (page - 1) * config.threadsPerPage,
        limit: config.threadsPerPage + 1,
      });
    let threads = list();
    // Une page au-delà de la dernière ramène à la dernière, pas à un état vide.
    if (threads.length === 0 && page > 1) {
      page = Math.max(1, Math.min(page, Math.ceil(forum.countThreads(db, req.user, { where }) / config.threadsPerPage)));
      threads = list();
    }
    res.render('recent', {
      title: req.t('nav.recent'),
      nav: 'recent',
      threads: threads.slice(0, config.threadsPerPage),
      page,
      hasMore: threads.length > config.threadsPerPage,
      onlyUnread,
      onlyFollowed,
    });
  });

  router.post('/read-all', auth.requireUser, (req, res) => {
    db.run('UPDATE users SET read_all_at = ? WHERE id = ?', now(), req.user.id);
    res.redirect('/recent');
  });

  router.get('/search', auth.rateLimit('search', 30, 60), (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 100);
    let page = pageNumber(req.query.page);
    const perPage = 20;
    let results = [];
    let hasMore = false;
    // Chaque mot devient un préfixe entre guillemets : la saisie ne peut pas
    // injecter d'opérateur de recherche.
    // Un mot d'une seule lettre, pris comme préfixe, ramènerait tout le forum.
    const terms = q.split(/\s+/).map((w) => w.replace(/["*]/g, '')).filter((w) => w.length >= 2).slice(0, 8).map((w) => `"${w}"*`);
    if (terms.length > 0 && q.replace(/["*\s]/g, '').length >= 2) {
      const rows = db.all(
        `SELECT p.id AS post_id, p.body, p.created_at, p.is_first, t.id, t.slug, t.title, t.label,
                t.solved_post_id, f.slug AS forum_slug, f.name_fr AS forum_name_fr, f.name_en AS forum_name_en,
                u.username, u.role, u.avatar
         FROM search s
         JOIN posts p ON p.id = s.rowid AND p.deleted_at IS NULL
         JOIN threads t ON t.id = p.thread_id AND t.deleted_at IS NULL
         JOIN forums f ON f.id = t.forum_id
         JOIN users u ON u.id = p.user_id
         WHERE search MATCH ? ORDER BY bm25(search, 8.0, 1.0) LIMIT 800`,
        terms.join(' ')
      );
      // Un sujet n'apparaît qu'une fois : on garde son message le mieux classé.
      // Le dédoublonnage se fait avant la pagination, sinon un même sujet
      // revenait d'une page à l'autre et d'autres étaient sautés.
      const byThread = new Set();
      const unique = rows.filter((row) => !byThread.has(row.id) && byThread.add(row.id));
      // Au-delà de la dernière page : on retombe sur la dernière.
      page = Math.min(page, Math.max(1, Math.ceil(unique.length / perPage)));
      const start = (page - 1) * perPage;
      hasMore = unique.length > start + perPage;
      results = unique.slice(start, start + perPage).map((row) => ({ ...row, excerpt: markdown.excerpt(row.body, 220) }));
    }
    // Un seul caractère ne cherche rien : on le dit plutôt que d'annoncer « aucun résultat ».
    const tooShort = q.length > 0 && terms.length === 0;
    res.render('search', { title: req.t('nav.search'), q, results, page, hasMore, tooShort });
  });

  /* ---------- Moteurs de recherche et flux ---------- */

  const xml = (value) =>
    String(value == null ? '' : value)
      // Interdits en XML : un seul de ces caractères rendrait tout le flux illisible.
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, '')
      .replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const origin = (req) => config.publicUrl || `${req.protocol}://${req.get('host')}`;

  router.get('/robots.txt', (req, res) => {
    res.type('text/plain').send(
      ['User-agent: *', 'Disallow: /admin', 'Disallow: /tickets', 'Disallow: /settings', 'Disallow: /notifications',
        'Disallow: /search', 'Disallow: /login', 'Disallow: /register', `Sitemap: ${origin(req)}/sitemap.xml`, ''].join('\n')
    );
  });

  router.get('/sitemap.xml', (req, res) => {
    const base = origin(req);
    const boards = db.all('SELECT slug FROM forums ORDER BY id');
    const threads = db.all(
      'SELECT id, slug, last_post_at FROM threads WHERE deleted_at IS NULL ORDER BY last_post_at DESC LIMIT 5000'
    );
    const urls = [
      `<url><loc>${base}/</loc></url>`,
      ...boards.map((b) => `<url><loc>${base}/f/${xml(b.slug)}</loc></url>`),
      ...threads.map(
        (t) =>
          `<url><loc>${base}${xml(forum.threadUrl(t))}</loc><lastmod>${new Date(t.last_post_at * 1000).toISOString()}</lastmod></url>`
      ),
    ];
    res.set('Cache-Control', 'public, max-age=3600');
    res
      .type('application/xml')
      .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`);
  });

  // Flux Atom : les derniers sujets du forum entier, ou d'un seul forum (?f=slug).
  router.get('/feed.xml', (req, res, next) => {
    const base = origin(req);
    const board = req.query.f ? db.get('SELECT * FROM forums WHERE slug = ?', String(req.query.f)) : null;
    if (req.query.f && !board) return next();
    const rows = db.all(
      `SELECT t.id, t.slug, t.title, t.created_at, t.last_post_at, u.username, p.body
       FROM threads t LEFT JOIN users u ON u.id = t.user_id
       LEFT JOIN posts p ON p.thread_id = t.id AND p.is_first = 1
       WHERE t.deleted_at IS NULL ${board ? 'AND t.forum_id = ?' : ''}
       ORDER BY t.created_at DESC LIMIT 30`,
      ...(board ? [board.id] : [])
    );
    const name = board ? `${board['name_' + req.lang] || board.name_fr} · MicroCoaster Forum` : 'MicroCoaster Forum';
    const self = `${base}/feed.xml${board ? '?f=' + encodeURIComponent(board.slug) : ''}`;
    const updated = new Date((rows.length ? Math.max(...rows.map((t) => t.last_post_at)) : now()) * 1000).toISOString();
    const entries = rows.map((t) => {
      const url = base + forum.threadUrl(t);
      return (
        `<entry><id>${xml(url)}</id><title>${xml(t.title)}</title><link href="${xml(url)}"/>` +
        `<updated>${new Date(t.last_post_at * 1000).toISOString()}</updated>` +
        `<published>${new Date(t.created_at * 1000).toISOString()}</published>` +
        `<author><name>${xml(t.username || '—')}</name></author>` +
        `<summary>${xml(markdown.excerpt(t.body, 300))}</summary></entry>`
      );
    });
    res.set('Cache-Control', 'public, max-age=600');
    res
      .type('application/atom+xml')
      .send(
        `<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom"><id>${xml(self)}</id>` +
          `<title>${xml(name)}</title><link href="${xml(base)}/"/><link rel="self" href="${xml(self)}"/>` +
          `<updated>${updated}</updated>${entries.join('')}</feed>`
      );
  });

  router.get('/rules', (req, res) => res.render('rules', { title: req.t('rules.title') }));

  // Flux temps réel : notifications du membre, plus le sujet ou le ticket ouvert.
  router.get('/live', (req, res) => {
    const names = [];
    if (req.user) names.push(`user:${req.user.id}`);
    const threadId = parseInt(req.query.thread, 10);
    if (threadId) names.push(`thread:${threadId}`);
    const ticketId = parseInt(req.query.ticket, 10);
    if (ticketId && req.user) {
      const ticket = db.get('SELECT user_id FROM tickets WHERE id = ?', ticketId);
      if (ticket && (ticket.user_id === req.user.id || auth.isStaff(req.user))) names.push(`ticket:${ticketId}`);
    }
    if (names.length === 0) return res.status(204).end();
    live.subscribe(req, res, names);
  });

  return router;
};
