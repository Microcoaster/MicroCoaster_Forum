'use strict';

const express = require('express');
const auth = require('../auth');
const forum = require('../forum');
const live = require('../live');
const { now } = require('../db');

const CATEGORIES = ['technical', 'product', 'warranty', 'business', 'other'];
const STATUSES = ['open', 'pending', 'answered', 'resolved', 'closed'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const clean = (value, max) => String(value || '').replace(/\r\n/g, '\n').trim().slice(0, max);
const MAX_BODY = 20000;
const ref = (id) => `MC-${String(id).padStart(4, '0')}`;

module.exports = (db) => {
  const router = express.Router();
  router.use('/tickets', auth.requireUser);

  /** Charge un ticket si le membre a le droit de le voir : le sien, ou tous pour l'équipe. */
  function load(req) {
    const ticket = db.get(
      `SELECT k.*, u.username, u.role, u.avatar, s.username AS assignee, s.role AS assignee_role
       FROM tickets k JOIN users u ON u.id = k.user_id LEFT JOIN users s ON s.id = k.assigned_to
       WHERE k.id = ?`,
      parseInt(req.params.id, 10) || 0
    );
    if (!ticket) return null;
    if (ticket.user_id !== req.user.id && !auth.isStaff(req.user)) return null;
    return ticket;
  }

  function addMessage(ticketId, userId, body, kind = 'message') {
    const html = kind === 'event' ? '' : forum.renderBody(db, body).html;
    const id = db.insert(
      'INSERT INTO ticket_messages (ticket_id, user_id, body, body_html, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ticketId,
      userId,
      body,
      html,
      kind,
      now()
    );
    db.run('UPDATE tickets SET updated_at = ? WHERE id = ?', now(), ticketId);
    // Une note interne ne doit rien signaler à l'auteur du ticket.
    if (kind !== 'note') live.publish(`ticket:${ticketId}`, 'message', { id, userId, internal: false });
    return id;
  }

  function setStatus(ticket, status, actorId) {
    if (ticket.status === status) return;
    db.run(
      'UPDATE tickets SET status = ?, closed_at = ? WHERE id = ?',
      status,
      status === 'closed' || status === 'resolved' ? now() : null,
      ticket.id
    );
    addMessage(ticket.id, actorId, `status:${status}`, 'event');
  }

  const staffIds = () =>
    db.all(`SELECT id FROM users WHERE role IN ('support', 'moderator', 'admin')`).map((row) => row.id);

  router.get('/tickets', (req, res) => {
    const staff = auth.isStaff(req.user);
    const view = staff && req.query.view !== 'mine' ? 'queue' : 'mine';
    const filter = ['active', 'unassigned', 'assigned', 'closed', 'all'].includes(req.query.filter)
      ? req.query.filter
      : 'active';
    const clauses = [];
    const params = [];
    if (view === 'mine') {
      clauses.push('k.user_id = ?');
      params.push(req.user.id);
    }
    if (filter === 'active') clauses.push(`k.status NOT IN ('closed', 'resolved')`);
    if (filter === 'closed') clauses.push(`k.status IN ('closed', 'resolved')`);
    if (filter === 'unassigned') clauses.push(`k.assigned_to IS NULL AND k.status NOT IN ('closed', 'resolved')`);
    if (filter === 'assigned') {
      clauses.push(`k.assigned_to = ? AND k.status NOT IN ('closed', 'resolved')`);
      params.push(req.user.id);
    }
    const tickets = db.all(
      `SELECT k.*, u.username, u.role, u.avatar, s.username AS assignee,
              (SELECT COUNT(*) FROM ticket_messages m WHERE m.ticket_id = k.id AND m.kind = 'message') AS messages
       FROM tickets k JOIN users u ON u.id = k.user_id LEFT JOIN users s ON s.id = k.assigned_to
       ${clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''}
       ORDER BY CASE WHEN k.status IN ('closed', 'resolved') THEN 1 ELSE 0 END,
                CASE k.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                k.updated_at DESC
       LIMIT 200`,
      ...params
    );
    const counts = staff
      ? db.get(
          `SELECT SUM(status = 'open') AS open, SUM(status = 'pending') AS pending,
                  SUM(status = 'answered') AS answered,
                  SUM(assigned_to IS NULL AND status NOT IN ('closed', 'resolved')) AS unassigned
           FROM tickets`
        )
      : null;
    res.render('tickets', { title: req.t('nav.tickets'), nav: 'tickets', tickets, view, filter, staff, counts, ref });
  });

  router.get('/tickets/new', (req, res) => {
    res.render('ticket-new', { title: req.t('ticket.new'), nav: 'tickets', values: {}, errors: {}, CATEGORIES });
  });

  router.post('/tickets/new', auth.rateLimit('ticket', 5, 3600), (req, res) => {
    const subject = clean(req.body.subject, 200).replace(/\s+/g, ' ');
    const body = clean(req.body.body, MAX_BODY + 1);
    const category = CATEGORIES.includes(req.body.category) ? req.body.category : null;
    const errors = {};
    if (subject.length < 4 || subject.length > 120) errors.subject = req.t('post.title_length');
    if (body.length < 10) errors.body = req.t('ticket.body_short');
    else if (body.length > MAX_BODY) errors.body = req.t('post.body_long');
    if (!category) errors.category = req.t('ticket.category_required');
    if (Object.keys(errors).length > 0) {
      return res.status(400).render('ticket-new', {
        title: req.t('ticket.new'),
        nav: 'tickets',
        values: { subject, body, category },
        errors,
        CATEGORIES,
      });
    }
    const id = db.tx(() => {
      const ticketId = db.insert(
        'INSERT INTO tickets (user_id, category, subject, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        req.user.id,
        category,
        subject,
        now(),
        now()
      );
      addMessage(ticketId, req.user.id, body);
      for (const staffId of staffIds()) {
        forum.notify(db, staffId, { type: 'ticket_new', actorId: req.user.id, ticketId });
      }
      return ticketId;
    });
    res.redirect(`/tickets/${id}`);
  });

  /** Page d'un ticket ; `reply` garde une réponse refusée dans sa boîte. */
  function showTicket(req, res, ticket, { status = 200, reply = {} } = {}) {
    const staff = auth.isStaff(req.user);
    const messages = db.all(
      `SELECT m.*, u.username, u.role, u.avatar FROM ticket_messages m
       LEFT JOIN users u ON u.id = m.user_id
       WHERE m.ticket_id = ? ${staff ? '' : `AND m.kind <> 'note'`} ORDER BY m.id`,
      ticket.id
    );
    const cleared = db.run(
      'UPDATE notifications SET read_at = ? WHERE user_id = ? AND ticket_id = ? AND read_at IS NULL',
      now(),
      req.user.id,
      ticket.id
    );
    if (Number(cleared.changes) > 0) res.locals.unread = forum.unreadCount(db, req.user.id);
    res.status(status).render('ticket', {
      reply,
      warranty: staff ? require('../warranty').forUser(db, ticket.user_id) : null,
      title: `${ref(ticket.id)} · ${ticket.subject}`,
      nav: 'tickets',
      ticket,
      messages,
      staff,
      ref,
      STATUSES,
      PRIORITIES,
      team: staff
        ? db.all(`SELECT id, username FROM users WHERE role IN ('support', 'moderator', 'admin') ORDER BY username`)
        : [],
      liveChannels: `ticket=${ticket.id}`,
    });
  }

  router.get('/tickets/:id', (req, res, next) => {
    const ticket = load(req);
    if (!ticket) return next();
    showTicket(req, res, ticket);
  });

  router.post('/tickets/:id/reply', auth.rateLimit('ticket-reply', 20, 60), (req, res, next) => {
    const ticket = load(req);
    if (!ticket) return next();
    const staff = auth.isStaff(req.user) && ticket.user_id !== req.user.id;
    const body = clean(req.body.body, MAX_BODY + 1);
    if (body.length < 2 || body.length > MAX_BODY) {
      const error = req.t(body.length < 2 ? 'post.body_short' : 'post.body_long');
      return showTicket(req, res, ticket, { status: 400, reply: { body, error, note: req.body.note === '1' } });
    }
    const note = staff && req.body.note === '1';
    db.tx(() => {
      addMessage(ticket.id, req.user.id, body, note ? 'note' : 'message');
      if (note) return;
      if (staff) {
        // La première réponse de l'équipe prend le ticket en charge.
        if (!ticket.assigned_to) {
          db.run('UPDATE tickets SET assigned_to = ? WHERE id = ?', req.user.id, ticket.id);
        }
        setStatus(ticket, 'answered', req.user.id);
        forum.notify(db, ticket.user_id, { type: 'ticket_reply', actorId: req.user.id, ticketId: ticket.id });
      } else {
        setStatus(ticket, 'open', req.user.id);
        const targets = ticket.assigned_to ? [ticket.assigned_to] : staffIds();
        for (const id of targets) {
          forum.notify(db, id, { type: 'ticket_reply', actorId: req.user.id, ticketId: ticket.id });
        }
      }
    });
    if (!note && ['closed', 'resolved'].includes(ticket.status)) res.flash('info', 'ticket.reopened');
    res.redirect(`/tickets/${ticket.id}#end`);
  });

  // Le demandeur peut clore ou rouvrir sa propre demande.
  router.post('/tickets/:id/close', auth.rateLimit('ticket-state', 10, 600), (req, res, next) => {
    const ticket = load(req);
    if (!ticket) return next();
    db.tx(() => setStatus(ticket, 'closed', req.user.id));
    res.redirect(`/tickets/${ticket.id}`);
  });

  router.post('/tickets/:id/reopen', auth.rateLimit('ticket-state', 10, 600), (req, res, next) => {
    const ticket = load(req);
    if (!ticket) return next();
    db.tx(() => setStatus(ticket, 'open', req.user.id));
    res.redirect(`/tickets/${ticket.id}`);
  });

  router.post('/tickets/:id/update', auth.requireRole(auth.isStaff), (req, res, next) => {
    const ticket = load(req);
    if (!ticket) return next();
    // Un propriétaire inconnu ou hors équipe est une erreur, pas un retrait silencieux.
    const asked = String(req.body.assigned_to || '').trim();
    if (
      asked &&
      !db.get(`SELECT 1 AS x FROM users WHERE id = ? AND role IN ('support', 'moderator', 'admin')`, parseInt(asked, 10) || 0)
    ) {
      return next(auth.httpError(400, 'error.bad_request'));
    }
    db.tx(() => {
      if (PRIORITIES.includes(req.body.priority) && req.body.priority !== ticket.priority) {
        db.run('UPDATE tickets SET priority = ? WHERE id = ?', req.body.priority, ticket.id);
        addMessage(ticket.id, req.user.id, `priority:${req.body.priority}`, 'event');
      }
      if (req.body.assigned_to !== undefined) {
        const assignee = db.get(
          `SELECT id, username FROM users WHERE id = ? AND role IN ('support', 'moderator', 'admin')`,
          parseInt(req.body.assigned_to, 10) || 0
        );
        const nextId = assignee ? assignee.id : null;
        if (nextId !== ticket.assigned_to) {
          db.run('UPDATE tickets SET assigned_to = ? WHERE id = ?', nextId, ticket.id);
          addMessage(ticket.id, req.user.id, `assign:${assignee ? assignee.username : ''}`, 'event');
          if (nextId) {
            forum.notify(db, nextId, { type: 'ticket_assigned', actorId: req.user.id, ticketId: ticket.id });
          }
        }
      }
      if (STATUSES.includes(req.body.status) && req.body.status !== ticket.status) {
        setStatus(ticket, req.body.status, req.user.id);
        forum.notify(db, ticket.user_id, { type: 'ticket_status', actorId: req.user.id, ticketId: ticket.id });
      }
    });
    res.redirect(`/tickets/${ticket.id}`);
  });

  return router;
};
