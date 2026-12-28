'use strict';

const config = require('./config');
const { now } = require('./db');
const markdown = require('./markdown');
const live = require('./live');

const LABELS = ['question', 'showcase', 'wip', 'guide', 'idea', 'bug', 'news'];
const REACTIONS = ['👍', '❤️', '🎢', '🔥', '😂', '🎉'];

function slugify(text) {
  const slug = String(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || 'sujet';
}

const threadUrl = (thread) => `/t/${thread.id}-${thread.slug}`;

/* ---------- Notifications ---------- */

const unreadCount = (db, userId) =>
  db.get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', userId).n;

function notify(db, userId, { type, actorId = null, threadId = null, postId = null, ticketId = null }) {
  if (userId === actorId) return;
  // Une seule notification non lue par sujet ou ticket : dix réponses ne font pas dix alertes.
  const pending = db.get(
    `SELECT id FROM notifications WHERE user_id = ? AND type = ? AND read_at IS NULL
     AND thread_id IS ? AND ticket_id IS ?`,
    userId,
    type,
    threadId,
    ticketId
  );
  if (pending) return;
  db.run(
    `INSERT INTO notifications (user_id, type, actor_id, thread_id, post_id, ticket_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    userId,
    type,
    actorId,
    threadId,
    postId,
    ticketId,
    now()
  );
  live.publish(`user:${userId}`, 'notify', { unread: unreadCount(db, userId) });
}

/* ---------- Compteurs ---------- */

function recountThread(db, threadId) {
  const last = db.get(
    `SELECT id, user_id, created_at FROM posts
     WHERE thread_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1`,
    threadId
  );
  const count = db.get(
    'SELECT COUNT(*) AS n FROM posts WHERE thread_id = ? AND deleted_at IS NULL',
    threadId
  ).n;
  if (!last) return;
  db.run(
    `UPDATE threads SET reply_count = ?, last_post_id = ?, last_post_user_id = ?, last_post_at = ?
     WHERE id = ?`,
    Math.max(0, count - 1),
    last.id,
    last.user_id,
    last.created_at,
    threadId
  );
}

function recountForum(db, forumId) {
  db.run(
    `UPDATE forums SET
       thread_count = (SELECT COUNT(*) FROM threads WHERE forum_id = ?1 AND deleted_at IS NULL),
       post_count = (SELECT COALESCE(SUM(reply_count + 1), 0) FROM threads
                     WHERE forum_id = ?1 AND deleted_at IS NULL),
       last_thread_id = (SELECT id FROM threads WHERE forum_id = ?1 AND deleted_at IS NULL
                         ORDER BY last_post_at DESC LIMIT 1)
     WHERE id = ?1`,
    forumId
  );
}

function recountUser(db, userId) {
  db.run(
    `UPDATE users SET
       post_count = (SELECT COUNT(*) FROM posts p JOIN threads t ON t.id = p.thread_id
                     WHERE p.user_id = ?1 AND p.deleted_at IS NULL AND t.deleted_at IS NULL),
       thread_count = (SELECT COUNT(*) FROM threads WHERE user_id = ?1 AND deleted_at IS NULL)
     WHERE id = ?1`,
    userId
  );
}

/* ---------- Écriture ---------- */

/** Rendu Markdown d'un message : les @mentions ne lient que des membres existants. */
const renderBody = (db, body) =>
  markdown.render(body, {
    exists: (name) => (db.get('SELECT username FROM users WHERE username = ?', name) || {}).username,
  });

function index(db, postId, title, body) {
  db.run('DELETE FROM search WHERE rowid = ?', postId);
  db.run('INSERT INTO search (rowid, title, body) VALUES (?, ?, ?)', postId, title, markdown.excerpt(body, 100000));
}

function notifyMentions(db, mentions, author, threadId, postId, skip = new Set()) {
  for (const name of mentions.slice(0, 10)) {
    const target = db.get('SELECT id FROM users WHERE username = ?', name);
    if (target && !skip.has(target.id)) {
      notify(db, target.id, { type: 'mention', actorId: author.id, threadId, postId });
      skip.add(target.id);
    }
  }
}

function createThread(db, { forum, user, title, body, label = null, at = now() }) {
  const { html, mentions } = renderBody(db, body);
  return db.tx(() => {
    const threadId = db.insert(
      `INSERT INTO threads (forum_id, user_id, title, slug, label, created_at, last_post_at, last_post_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      forum.id,
      user.id,
      title,
      slugify(title),
      LABELS.includes(label) ? label : null,
      at,
      at,
      user.id
    );
    const postId = db.insert(
      `INSERT INTO posts (thread_id, user_id, body, body_html, is_first, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`,
      threadId,
      user.id,
      body,
      html,
      at
    );
    db.run('UPDATE threads SET last_post_id = ? WHERE id = ?', postId, threadId);
    db.run(
      `UPDATE forums SET thread_count = thread_count + 1, post_count = post_count + 1,
       last_thread_id = ? WHERE id = ?`,
      threadId,
      forum.id
    );
    db.run(
      'UPDATE users SET thread_count = thread_count + 1, post_count = post_count + 1 WHERE id = ?',
      user.id
    );
    db.run('INSERT OR IGNORE INTO subscriptions (user_id, thread_id) VALUES (?, ?)', user.id, threadId);
    db.run(
      'INSERT OR REPLACE INTO thread_reads (user_id, thread_id, last_post_id) VALUES (?, ?, ?)',
      user.id,
      threadId,
      postId
    );
    index(db, postId, title, body);
    notifyMentions(db, mentions, user, threadId, postId);
    return db.get('SELECT * FROM threads WHERE id = ?', threadId);
  });
}

function createPost(db, { thread, user, body, at = now() }) {
  const { html, mentions } = renderBody(db, body);
  const post = db.tx(() => {
    const postId = db.insert(
      'INSERT INTO posts (thread_id, user_id, body, body_html, created_at) VALUES (?, ?, ?, ?, ?)',
      thread.id,
      user.id,
      body,
      html,
      at
    );
    db.run(
      `UPDATE threads SET reply_count = reply_count + 1, last_post_id = ?, last_post_user_id = ?,
       last_post_at = ? WHERE id = ?`,
      postId,
      user.id,
      at,
      thread.id
    );
    db.run(
      'UPDATE forums SET post_count = post_count + 1, last_thread_id = ? WHERE id = ?',
      thread.id,
      thread.forum_id
    );
    db.run('UPDATE users SET post_count = post_count + 1 WHERE id = ?', user.id);
    db.run(
      'INSERT OR REPLACE INTO thread_reads (user_id, thread_id, last_post_id) VALUES (?, ?, ?)',
      user.id,
      thread.id,
      postId
    );
    index(db, postId, '', body);

    const told = new Set([user.id]);
    notifyMentions(db, mentions, user, thread.id, postId, told);
    for (const sub of db.all('SELECT user_id FROM subscriptions WHERE thread_id = ?', thread.id)) {
      if (told.has(sub.user_id)) continue;
      notify(db, sub.user_id, { type: 'reply', actorId: user.id, threadId: thread.id, postId });
    }
    db.run('INSERT OR IGNORE INTO subscriptions (user_id, thread_id) VALUES (?, ?)', user.id, thread.id);
    return { id: postId };
  });
  live.publish(`thread:${thread.id}`, 'post', { id: post.id, userId: user.id, username: user.username });
  return post;
}

function editPost(db, post, thread, { body, title, label }) {
  const { html } = renderBody(db, body);
  db.tx(() => {
    db.run('UPDATE posts SET body = ?, body_html = ?, edited_at = ? WHERE id = ?', body, html, now(), post.id);
    if (post.is_first && title) {
      db.run(
        'UPDATE threads SET title = ?, slug = ?, label = ? WHERE id = ?',
        title,
        slugify(title),
        LABELS.includes(label) ? label : null,
        thread.id
      );
    }
    index(db, post.id, post.is_first ? title || thread.title : '', body);
  });
}

/** Suppression douce : le message disparaît des pages mais reste en base. */
function deletePost(db, post, thread) {
  db.tx(() => {
    if (post.is_first) {
      db.run('UPDATE threads SET deleted_at = ? WHERE id = ?', now(), thread.id);
      // Plus rien à voir : les alertes et signalements du sujet disparaissent avec lui.
      db.run('DELETE FROM notifications WHERE thread_id = ?', thread.id);
      db.run("UPDATE reports SET status = 'handled' WHERE status = 'open' AND post_id IN (SELECT id FROM posts WHERE thread_id = ?)", thread.id);
      for (const row of db.all('SELECT id FROM posts WHERE thread_id = ?', thread.id)) {
        db.run('DELETE FROM search WHERE rowid = ?', row.id);
      }
      for (const row of db.all('SELECT DISTINCT user_id FROM posts WHERE thread_id = ?', thread.id)) {
        recountUser(db, row.user_id);
      }
    } else {
      db.run('UPDATE posts SET deleted_at = ? WHERE id = ?', now(), post.id);
      db.run('DELETE FROM search WHERE rowid = ?', post.id);
      db.run('DELETE FROM notifications WHERE post_id = ?', post.id);
      db.run("UPDATE reports SET status = 'handled' WHERE status = 'open' AND post_id = ?", post.id);
      if (thread.solved_post_id === post.id) {
        db.run('UPDATE threads SET solved_post_id = NULL WHERE id = ?', thread.id);
      }
      recountThread(db, thread.id);
      recountUser(db, post.user_id);
    }
    recountForum(db, thread.forum_id);
  });
}

function moveThread(db, thread, forumId) {
  db.tx(() => {
    db.run('UPDATE threads SET forum_id = ? WHERE id = ?', forumId, thread.id);
    recountForum(db, thread.forum_id);
    recountForum(db, forumId);
  });
}

function toggleReaction(db, post, user, emoji) {
  return db.tx(() => {
    const existing = db.get(
      'SELECT 1 AS x FROM reactions WHERE post_id = ? AND user_id = ? AND emoji = ?',
      post.id,
      user.id,
      emoji
    );
    const mine = () => db.get('SELECT COUNT(*) AS n FROM reactions WHERE post_id = ? AND user_id = ?', post.id, user.id).n;
    const before = mine();
    if (existing) {
      db.run('DELETE FROM reactions WHERE post_id = ? AND user_id = ? AND emoji = ?', post.id, user.id, emoji);
    } else {
      db.run('INSERT INTO reactions (post_id, user_id, emoji) VALUES (?, ?, ?)', post.id, user.id, emoji);
    }
    // Une personne vaut un point de réputation par message, quel que soit le
    // nombre d'émojis qu'elle y pose.
    const delta = Math.sign(mine()) - Math.sign(before);
    if (delta && post.user_id !== user.id) {
      db.run('UPDATE users SET reputation = MAX(0, reputation + ?) WHERE id = ?', delta, post.user_id);
    }
    return reactionsFor(db, [post.id], user.id).get(post.id) || [];
  });
}

/* ---------- Lecture ---------- */

/** Réactions regroupées par message : Map(postId → [{ emoji, count, mine }]). */
function reactionsFor(db, postIds, userId) {
  const map = new Map();
  if (postIds.length === 0) return map;
  const marks = postIds.map(() => '?').join(',');
  const rows = db.all(
    `SELECT post_id, emoji, COUNT(*) AS count, MAX(user_id = ?) AS mine
     FROM reactions WHERE post_id IN (${marks}) GROUP BY post_id, emoji`,
    userId || 0,
    ...postIds
  );
  for (const row of rows) {
    if (!map.has(row.post_id)) map.set(row.post_id, []);
    map.get(row.post_id).push({ emoji: row.emoji, count: row.count, mine: !!row.mine });
  }
  for (const list of map.values()) {
    list.sort((a, b) => REACTIONS.indexOf(a.emoji) - REACTIONS.indexOf(b.emoji));
  }
  return map;
}

const THREAD_COLUMNS = `
  t.*, f.slug AS forum_slug, f.name_fr AS forum_name_fr, f.name_en AS forum_name_en,
  a.username AS author_name, a.role AS author_role, a.avatar AS author_avatar,
  l.username AS last_name, l.role AS last_role, l.avatar AS last_avatar,
  CASE WHEN ?1 = 0 THEN 0
       WHEN t.last_post_at <= ?2 THEN 0
       WHEN r.last_post_id IS NULL OR r.last_post_id < t.last_post_id THEN 1
       ELSE 0 END AS unread`;
const THREAD_JOINS = `
  FROM threads t
  JOIN forums f ON f.id = t.forum_id
  JOIN users a ON a.id = t.user_id
  LEFT JOIN users l ON l.id = t.last_post_user_id
  LEFT JOIN thread_reads r ON r.thread_id = t.id AND r.user_id = ?1`;

/**
 * Liste de sujets. `where` et `order` sont des fragments SQL fixés par
 * l'appelant, jamais par la requête HTTP ; les valeurs passent par `params`,
 * numérotées à partir de ?5 (les quatre premières places sont prises).
 */
function listThreads(db, user, { where = '1', params = [], order = 't.last_post_at DESC', limit, offset = 0 }) {
  return db.all(
    `SELECT ${THREAD_COLUMNS} ${THREAD_JOINS}
     WHERE t.deleted_at IS NULL AND ${where}
     ORDER BY ${order} LIMIT ?3 OFFSET ?4`,
    user ? user.id : 0,
    user ? user.read_all_at : 0,
    limit || config.threadsPerPage,
    offset,
    ...params
  );
}

/** Nombre de sujets d'une liste, avec les mêmes conditions que listThreads (?1 et ?2 seulement). */
function countThreads(db, user, { where = '1' } = {}) {
  return db.get(
    `SELECT COUNT(*) AS n ${THREAD_JOINS} WHERE t.deleted_at IS NULL AND ${where}`,
    ...(where.includes('?2') ? [user ? user.id : 0, user ? user.read_all_at : 0] : [user ? user.id : 0])
  ).n;
}

function markRead(db, user, thread, lastPostId) {
  db.run(
    `INSERT INTO thread_reads (user_id, thread_id, last_post_id) VALUES (?, ?, ?)
     ON CONFLICT (user_id, thread_id) DO UPDATE SET last_post_id = MAX(last_post_id, excluded.last_post_id)`,
    user.id,
    thread.id,
    lastPostId
  );
  const cleared = db.run(
    `UPDATE notifications SET read_at = ? WHERE user_id = ? AND thread_id = ? AND read_at IS NULL
       AND (post_id IS NULL OR post_id <= ?)`,
    now(),
    user.id,
    thread.id,
    lastPostId
  );
  return Number(cleared.changes) > 0;
}

/** Page sur laquelle se trouve un message dans son sujet. */
function pageOfPost(db, threadId, postId) {
  const before = db.get(
    'SELECT COUNT(*) AS n FROM posts WHERE thread_id = ? AND deleted_at IS NULL AND id < ?',
    threadId,
    postId
  ).n;
  return Math.floor(before / config.postsPerPage) + 1;
}

const postUrl = (db, thread, postId) => {
  const page = pageOfPost(db, thread.id, postId);
  return `${threadUrl(thread)}${page > 1 ? `?page=${page}` : ''}#p${postId}`;
};

/** Chiffres du pied d'accueil, recalculés au plus une fois toutes les 30 secondes. */
let statsCache = { at: 0, value: null };
function stats(db) {
  if (Date.now() - statsCache.at < 30000 && statsCache.db === db) return statsCache.value;
  const value = {
    threads: db.get('SELECT COALESCE(SUM(thread_count), 0) AS n FROM forums').n,
    posts: db.get('SELECT COALESCE(SUM(post_count), 0) AS n FROM forums').n,
    members: db.get('SELECT COUNT(*) AS n FROM users').n,
    newest: db.get('SELECT username, role FROM users ORDER BY id DESC LIMIT 1'),
  };
  statsCache = { at: Date.now(), value, db };
  return value;
}

const onlineUsers = (db) =>
  db.all(
    `SELECT username, role, avatar FROM users WHERE last_seen_at > ?
     ORDER BY last_seen_at DESC LIMIT 40`,
    now() - 600
  );

module.exports = {
  LABELS,
  REACTIONS,
  slugify,
  threadUrl,
  postUrl,
  notify,
  unreadCount,
  recountForum,
  recountThread,
  recountUser,
  renderBody,
  createThread,
  createPost,
  editPost,
  deletePost,
  moveThread,
  toggleReaction,
  reactionsFor,
  listThreads,
  countThreads,
  markRead,
  pageOfPost,
  stats,
  onlineUsers,
};
