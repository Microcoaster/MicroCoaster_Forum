'use strict';

const express = require('express');
const auth = require('../auth');
const forum = require('../forum');
const markdown = require('../markdown');
const view = require('../view');
const { now } = require('../db');
const config = require('../config');
const warranty = require('../warranty');

const clean = (value, max) => String(value || '').trim().slice(0, max);
const DURATIONS = { '1h': 3600, '1d': 86400, '7d': 7 * 86400, '30d': 30 * 86400, forever: 100 * 365 * 86400 };

module.exports = (db) => {
  const router = express.Router();
  const httpError = auth.httpError;
  router.use('/admin', auth.requireRole(auth.isMod));
  const adminOnly = auth.requireRole(auth.isAdmin);

  const log = (req, targetId, action, detail = '') =>
    db.run(
      'INSERT INTO mod_log (moderator_id, target_user_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
      req.user.id,
      targetId,
      action,
      detail,
      now()
    );

  router.use('/admin', (req, res, next) => {
    res.locals.nav = 'admin';
    res.locals.openReports = db.get(
      `SELECT COUNT(*) AS n FROM reports r JOIN posts p ON p.id = r.post_id JOIN threads t ON t.id = p.thread_id
       WHERE r.status = 'open' AND p.deleted_at IS NULL AND t.deleted_at IS NULL`
    ).n;
    next();
  });

  router.get('/admin', (req, res) => {
    const week = now() - 7 * 86400;
    res.render('admin/dashboard', {
      title: req.t('admin.title'),
      tab: 'dashboard',
      figures: {
        members: db.get('SELECT COUNT(*) AS n FROM users').n,
        newMembers: db.get('SELECT COUNT(*) AS n FROM users WHERE created_at > ?', week).n,
        posts: db.get('SELECT COUNT(*) AS n FROM posts WHERE deleted_at IS NULL').n,
        newPosts: db.get('SELECT COUNT(*) AS n FROM posts WHERE deleted_at IS NULL AND created_at > ?', week).n,
        openTickets: db.get(`SELECT COUNT(*) AS n FROM tickets WHERE status NOT IN ('closed', 'resolved')`).n,
        sanctioned: db.get('SELECT COUNT(*) AS n FROM users WHERE banned_until > ?1 OR muted_until > ?1', now()).n,
      },
      entries: db.all(
        `SELECT m.*, a.username AS moderator, t.username AS target FROM mod_log m
         LEFT JOIN users a ON a.id = m.moderator_id LEFT JOIN users t ON t.id = m.target_user_id
         ORDER BY m.id DESC LIMIT 12`
      ),
    });
  });

  /* ---------- Signalements ---------- */

  const canHandle = (user, author) =>
    auth.isAdmin(user) || (author.id !== user.id && auth.rank(author) < auth.rank(user));

  router.get('/admin/reports', (req, res) => {
    const reports = db.all(
      `SELECT r.*, p.body, p.thread_id, p.user_id AS author_id, a.username AS author, a.role AS author_role,
              u.username AS reporter, t.title AS thread_title
       FROM reports r
       JOIN posts p ON p.id = r.post_id JOIN users a ON a.id = p.user_id
       JOIN users u ON u.id = r.reporter_id JOIN threads t ON t.id = p.thread_id
       WHERE r.status = 'open' AND p.deleted_at IS NULL AND t.deleted_at IS NULL ORDER BY r.id DESC LIMIT 100`
    );
    // Un signalement qui vise soi-même, ou un rang égal ou supérieur, revient à un administrateur.
    const mine = reports.filter((r) => canHandle(req.user, { id: r.author_id, role: r.author_role }));
    res.render('admin/reports', {
      title: req.t('admin.reports'),
      tab: 'reports',
      reports: mine.map((r) => ({ ...r, excerpt: markdown.excerpt(r.body, 300) })),
    });
  });

  router.post('/admin/reports/:id', (req, res, next) => {
    const status = req.body.action === 'dismiss' ? 'dismissed' : 'handled';
    const id = parseInt(req.params.id, 10) || 0;
    const report = db.get(
      `SELECT r.post_id, p.user_id AS author_id, a.role AS author_role
       FROM reports r JOIN posts p ON p.id = r.post_id JOIN users a ON a.id = p.user_id WHERE r.id = ?`,
      id
    );
    if (report && !canHandle(req.user, { id: report.author_id, role: report.author_role })) {
      return next(httpError(403, 'error.forbidden'));
    }
    const done = db.run(
      `UPDATE reports SET status = ?, handled_by = ? WHERE id = ? AND status = 'open'`,
      status,
      req.user.id,
      id
    );
    if (done.changes) {
      log(req, report ? report.author_id : null, 'report', `${status} · #${report ? report.post_id : '?'}`);
    } else {
      res.flash('info', 'admin.report_stale');
    }
    res.redirect('/admin/reports');
  });

  /* ---------- Membres ---------- */

  router.get('/admin/users', (req, res) => {
    const q = clean(req.query.q, 60);
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
    // L'adresse d'un membre est une donnée personnelle : seuls les
    // administrateurs la voient et peuvent chercher dessus.
    const seesEmail = req.user.role === 'admin';
    res.render('admin/users', {
      seesEmail,
      title: req.t('admin.users'),
      tab: 'users',
      q,
      users: db.all(
        `SELECT id, username, ${seesEmail ? 'email' : 'NULL AS email'}, role, avatar, post_count, created_at, last_seen_at, banned_until, muted_until
         FROM users WHERE username LIKE ?1 ESCAPE '\\' ${seesEmail ? "OR email LIKE ?1 ESCAPE '\\'" : ''}
         ORDER BY id DESC LIMIT 100`,
        like
      ),
      ROLES: auth.ROLES,
      DURATIONS: Object.keys(DURATIONS),
      t0: now(),
    });
  });

  router.post('/admin/users/:id/role', adminOnly, (req, res, next) => {
    const target = db.get('SELECT * FROM users WHERE id = ?', parseInt(req.params.id, 10) || 0);
    if (!target || !auth.ROLES.includes(req.body.role)) return next(httpError(400, 'error.bad_request'));
    // Personne ne retire son propre rôle : il resterait un forum sans administrateur.
    if (target.id === req.user.id) return next(httpError(400, 'admin.own_role'));
    db.run('UPDATE users SET role = ? WHERE id = ?', req.body.role, target.id);
    // Quelqu'un qui quitte l'équipe rend ses demandes de support : elles
    // reviennent dans la file commune, et les réponses préviennent à nouveau l'équipe.
    if (!auth.isStaff({ role: req.body.role })) db.run('UPDATE tickets SET assigned_to = NULL WHERE assigned_to = ?', target.id);
    log(req, target.id, 'role', `${target.role} → ${req.body.role}`);
    res.redirect(req.body.back === 'profile' ? `/u/${target.username}` : '/admin/users?q=' + encodeURIComponent(target.username));
  });

  // Insignes donnés par l'équipe ; les autres marqueurs déjà stockés (discord…) restent tels quels.
  router.post('/admin/users/:id/badges', adminOnly, (req, res, next) => {
    const target = db.get('SELECT * FROM users WHERE id = ?', parseInt(req.params.id, 10) || 0);
    if (!target) return next();
    const asked = [].concat(req.body.badges || []).map(String);
    const kept = String(target.badges || '').split(',').filter((b) => b && !view.BADGES.includes(b));
    const chosen = view.BADGES.filter((b) => asked.includes(b));
    const next_ = [...kept, ...chosen].join(',');
    db.run('UPDATE users SET badges = ? WHERE id = ?', next_, target.id);
    // La couleur du pseudo est gardée en mémoire : on la recalcule tout de suite.
    if (req.app.locals.resetTones) req.app.locals.resetTones();
    log(req, target.id, 'badges', `${chosen.join(', ') || '—'}`);
    res.redirect(`/u/${target.username}`);
  });

  // Rattache un compte importé du Discord au compte qu'une personne s'est créé
  // sous un autre pseudo : messages, rôle, insignes et identifiant Discord suivent.
  router.post('/admin/users/:id/merge', adminOnly, (req, res, next) => {
    const source = db.get('SELECT * FROM users WHERE id = ?', parseInt(req.params.id, 10) || 0);
    const target = db.get('SELECT * FROM users WHERE username = ?', clean(req.body.into, 20));
    const usable = (hash) => hash !== 'unclaimed' && hash !== 'locked';
    if (!source || !target || source.id === target.id || usable(source.password_hash) || !usable(target.password_hash)) {
      res.flash('error', 'discord.merge_bad');
      return res.redirect(source ? `/u/${source.username}` : '/admin/users');
    }
    db.tx(() => {
      for (const [table, column] of [['threads', 'user_id'], ['threads', 'last_post_user_id'], ['posts', 'user_id'], ['uploads', 'user_id']]) {
        db.run(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`, target.id, source.id);
      }
      for (const table of ['reactions', 'subscriptions', 'thread_reads']) {
        db.run(`UPDATE OR IGNORE ${table} SET user_id = ? WHERE user_id = ?`, target.id, source.id);
      }
      // « discord » marque un compte importé : le compte réel ne le reprend pas.
      const badges = [...new Set([...String(target.badges || '').split(','), ...String(source.badges || '').split(',')].filter((b) => b && b !== 'discord'))].join(',');
      // Le rôle le plus élevé des deux l'emporte : un compte d'équipe importé garde son rang.
      const role = auth.rank(source) > auth.rank(target) || (target.role === 'member' && source.role === 'premium') ? source.role : target.role;
      const name = req.body.take_name ? source.username : target.username;
      db.run('DELETE FROM users WHERE id = ?', source.id);
      db.run(
        `UPDATE users SET username = ?, display_name = COALESCE(display_name, ?), role = ?, badges = ?, discord_id = COALESCE(discord_id, ?), avatar = COALESCE(avatar, ?),
           cover = COALESCE(cover, ?), title = CASE WHEN title = '' THEN ? ELSE title END,
           post_count = post_count + ?, thread_count = thread_count + ?, reputation = reputation + ?,
           created_at = MIN(created_at, ?) WHERE id = ?`,
        name,
        req.body.take_name ? null : source.username,
        role,
        badges,
        source.discord_id,
        source.avatar,
        source.cover,
        source.title,
        source.post_count,
        source.thread_count,
        source.reputation,
        source.created_at,
        target.id
      );
    });
    const kept = req.body.take_name ? source.username : target.username;
    if (req.app.locals.resetTones) req.app.locals.resetTones();
    log(req, target.id, 'merge', `${source.username} → ${target.username}`);
    res.redirect(`/u/${kept}`);
  });

  // Un compte importé n'a pas de mot de passe. Ce lien, à usage unique, laisse
  // son propriétaire en choisir un. Il n'existe pas pour un compte déjà actif :
  // il ne peut donc pas servir à prendre le compte de quelqu'un.
  router.post('/admin/users/:id/access-link', adminOnly, (req, res, next) => {
    const target = db.get('SELECT id, username, password_hash FROM users WHERE id = ?', parseInt(req.params.id, 10) || 0);
    if (!target) return next();
    if (target.password_hash !== 'unclaimed' && target.password_hash !== 'locked') return next(httpError(400, 'error.bad_request'));
    const value = auth.token();
    db.tx(() => {
      db.run('DELETE FROM access_links WHERE user_id = ? OR expires_at < ?', target.id, now());
      db.run('INSERT INTO access_links (token_hash, user_id, created_by, expires_at) VALUES (?, ?, ?, ?)', auth.sha(value), target.id, req.user.id, now() + 48 * 3600);
    });
    log(req, target.id, 'access_link');
    res.render('admin/access-link', {
      title: req.t('access.ready_title', { name: target.username }),
      tab: 'users',
      target,
      link: `${config.publicUrl || `${req.protocol}://${req.get('host')}`}/access/${value}`,
    });
  });

  router.post('/admin/users/:id/sanction', (req, res, next) => {
    const target = db.get('SELECT * FROM users WHERE id = ?', parseInt(req.params.id, 10) || 0);
    if (!target) return next();
    // On ne sanctionne que plus bas que soi.
    if (auth.rank(target) >= auth.rank(req.user)) return next(httpError(403, 'error.forbidden'));
    const kind = req.body.kind;
    const reason = clean(req.body.reason, 300);
    const seconds = Object.hasOwn(DURATIONS, req.body.duration) ? DURATIONS[req.body.duration] : 0;
    if (kind === 'mute' || kind === 'ban') {
      if (!seconds) return next(httpError(400, 'error.bad_request'));
      db.run(
        `UPDATE users SET ${kind === 'ban' ? 'banned_until' : 'muted_until'} = ?, sanction_reason = ? WHERE id = ?`,
        now() + seconds,
        reason,
        target.id
      );
      if (kind === 'ban') auth.destroyUserSessions(db, target.id);
      log(req, target.id, kind, `${req.body.duration} · ${reason}`);
    } else if (kind === 'lift') {
      db.run('UPDATE users SET banned_until = NULL, muted_until = NULL, sanction_reason = NULL WHERE id = ?', target.id);
      log(req, target.id, 'lift', reason);
    } else {
      return next(httpError(400, 'error.bad_request'));
    }
    res.redirect(`/u/${target.username}`);
  });

  /* ---------- Structure du forum ---------- */

  const structure = () =>
    db.all('SELECT * FROM categories ORDER BY position, id').map((category) => ({
      ...category,
      forums: db.all('SELECT * FROM forums WHERE category_id = ? ORDER BY position, id', category.id),
    }));

  router.get('/admin/structure', adminOnly, (req, res) => {
    res.render('admin/structure', {
      title: req.t('admin.structure'),
      tab: 'structure',
      board: structure(),
      ICON_NAMES: view.ICON_NAMES,
    });
  });

  router.post('/admin/categories', adminOnly, (req, res, next) => {
    const nameFr = clean(req.body.name_fr, 60);
    const nameEn = clean(req.body.name_en, 60) || nameFr;
    if (!nameFr) return next(httpError(400, 'error.bad_request'));
    const position = db.get('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM categories').n;
    db.run('INSERT INTO categories (name_fr, name_en, position) VALUES (?, ?, ?)', nameFr, nameEn, position);
    log(req, null, 'structure', `category + ${nameEn}`);
    res.redirect('/admin/structure');
  });

  router.post('/admin/categories/:id', adminOnly, (req, res, next) => {
    const id = parseInt(req.params.id, 10) || 0;
    if (req.body.action === 'delete') {
      if (db.get('SELECT 1 AS x FROM forums WHERE category_id = ?', id)) {
        return next(httpError(400, 'admin.category_not_empty'));
      }
      const gone = db.get('SELECT name_en FROM categories WHERE id = ?', id);
      db.run('DELETE FROM categories WHERE id = ?', id);
      log(req, null, 'structure', `category − ${gone ? gone.name_en : id}`);
    } else {
      const nameFr = clean(req.body.name_fr, 60);
      if (!nameFr) return next(httpError(400, 'error.bad_request'));
      db.run(
        'UPDATE categories SET name_fr = ?, name_en = ?, position = ? WHERE id = ?',
        nameFr,
        clean(req.body.name_en, 60) || nameFr,
        parseInt(req.body.position, 10) || 0,
        id
      );
      log(req, null, 'structure', `category ~ ${clean(req.body.name_en, 60) || nameFr}`);
    }
    res.redirect('/admin/structure');
  });

  function forumFields(req) {
    const nameFr = clean(req.body.name_fr, 60);
    return {
      nameFr,
      nameEn: clean(req.body.name_en, 60) || nameFr,
      descFr: clean(req.body.desc_fr, 200),
      descEn: clean(req.body.desc_en, 200),
      icon: view.ICON_NAMES.includes(req.body.icon) ? req.body.icon : 'chat',
      staffOnly: req.body.staff_only ? 1 : 0,
      categoryId: parseInt(req.body.category_id, 10) || 0,
      position: parseInt(req.body.position, 10) || 0,
    };
  }

  router.post('/admin/forums', adminOnly, (req, res, next) => {
    const f = forumFields(req);
    if (!f.nameFr || !db.get('SELECT 1 AS x FROM categories WHERE id = ?', f.categoryId)) {
      return next(httpError(400, 'error.bad_request'));
    }
    let slug = forum.slugify(f.nameEn);
    while (db.get('SELECT 1 AS x FROM forums WHERE slug = ?', slug)) slug += '-2';
    const position = db.get(
      'SELECT COALESCE(MAX(position), -1) + 1 AS n FROM forums WHERE category_id = ?',
      f.categoryId
    ).n;
    db.run(
      `INSERT INTO forums (category_id, slug, icon, name_fr, name_en, desc_fr, desc_en, staff_only, position)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      f.categoryId,
      slug,
      f.icon,
      f.nameFr,
      f.nameEn,
      f.descFr,
      f.descEn,
      f.staffOnly,
      position
    );
    log(req, null, 'structure', `forum + ${f.nameEn}`);
    res.redirect('/admin/structure');
  });

  router.post('/admin/forums/:id', adminOnly, (req, res, next) => {
    const id = parseInt(req.params.id, 10) || 0;
    if (req.body.action === 'delete') {
      // Un forum qui contient des sujets ne se supprime pas : il faut d'abord les déplacer.
      const gone = db.get('SELECT name_en FROM forums WHERE id = ?', id);
      if (!gone) return next();
      // Les sujets déjà supprimés ne comptent pas : ils partent avec le forum.
      if (db.get('SELECT 1 AS x FROM threads WHERE forum_id = ? AND deleted_at IS NULL', id)) {
        return next(httpError(400, 'admin.forum_not_empty'));
      }
      db.tx(() => {
        db.run('DELETE FROM threads WHERE forum_id = ?', id);
        db.run('DELETE FROM forums WHERE id = ?', id);
      });
      log(req, null, 'structure', `forum − ${gone.name_en}`);
      return res.redirect('/admin/structure');
    }
    const f = forumFields(req);
    if (!f.nameFr || !db.get('SELECT 1 AS x FROM categories WHERE id = ?', f.categoryId)) {
      return next(httpError(400, 'error.bad_request'));
    }
    db.run(
      `UPDATE forums SET category_id = ?, icon = ?, name_fr = ?, name_en = ?, desc_fr = ?, desc_en = ?,
       staff_only = ?, position = ? WHERE id = ?`,
      f.categoryId,
      f.icon,
      f.nameFr,
      f.nameEn,
      f.descFr,
      f.descEn,
      f.staffOnly,
      f.position,
      id
    );
    log(req, null, 'structure', `forum ~ ${f.nameEn}`);
    res.redirect('/admin/structure');
  });

  /* ---------- Codes de garantie ---------- */

  const codesPage = (req, res, fresh = []) =>
    res.render('admin/codes', {
      title: req.t('warranty.admin_title'),
      tab: 'codes',
      fresh,
      codes: db.all(
        `SELECT c.id, c.hint, c.order_ref, c.created_at, c.used_at, c.revoked_at, u.username, u.role
         FROM warranty_codes c LEFT JOIN users u ON u.id = c.used_by ORDER BY c.id DESC LIMIT 300`
      ),
      totals: db.get(
        `SELECT COUNT(*) AS n, SUM(used_by IS NOT NULL AND revoked_at IS NULL) AS used, SUM(revoked_at IS NOT NULL) AS revoked
         FROM warranty_codes`
      ),
    });

  router.get('/admin/codes', adminOnly, (req, res) => codesPage(req, res));

  // Un code par ligne saisie : la ligne est la référence de commande.
  router.post('/admin/codes', adminOnly, (req, res) => {
    const orders = String(req.body.orders || '').split(/\r?\n/).map((line) => line.trim().slice(0, 60)).filter(Boolean).slice(0, 100);
    if (orders.length === 0) return next400(req, res);
    const fresh = db.tx(() => orders.map((orderRef) => ({ orderRef, code: warranty.create(db, { orderRef, by: req.user.id }) })));
    log(req, null, 'codes', String(fresh.length));
    // Les codes ne sont affichés que sur cette réponse : la base n'en garde que l'empreinte.
    res.set('Cache-Control', 'no-store');
    codesPage(req, res, fresh);
  });

  router.post('/admin/codes/:id/revoke', adminOnly, (req, res, next) => {
    const row = db.get('SELECT * FROM warranty_codes WHERE id = ?', parseInt(req.params.id, 10) || 0);
    if (!row) return next();
    if (!row.revoked_at) {
      db.run('UPDATE warranty_codes SET revoked_at = ? WHERE id = ?', now(), row.id);
      // La référence de commande reste sur la page des codes, réservée aux administrateurs.
      log(req, row.used_by, 'code_revoke', `…${row.hint}`);
      // Le Premium venait de ce code : sans autre code actif, le membre redevient simple membre.
      if (row.used_by && !warranty.forUser(db, row.used_by)) {
        db.run("UPDATE users SET role = 'member' WHERE id = ? AND role = 'premium'", row.used_by);
      }
    }
    res.redirect('/admin/codes');
  });

  function next400(req, res) {
    res.flash('error', 'warranty.orders_required');
    res.redirect('/admin/codes');
  }

  router.get('/admin/log', (req, res) => {
    res.render('admin/log', {
      title: req.t('admin.log'),
      tab: 'log',
      entries: db.all(
        `SELECT m.*, a.username AS moderator, t.username AS target FROM mod_log m
         LEFT JOIN users a ON a.id = m.moderator_id LEFT JOIN users t ON t.id = m.target_user_id
         ORDER BY m.id DESC LIMIT 200`
      ),
    });
  });

  return router;
};
