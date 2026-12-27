'use strict';

/**
 * Reprend le serveur Discord MicroCoaster dans le forum.
 *   node scripts/import-discord.js data/discord [--force]
 *
 * Le dossier contient :
 *   messages.json       salons publics : { channels, users, suggestions }
 *   members.json        membres du serveur et leurs rôles : [{ name, uid, roles }]
 *   announcements.json  annonces remises en page à la main
 *   topics.json         conversations du salon de discussion triées en sujets
 *   images/             <salon>_<message>_<n>.webp
 *   avatars/            <identifiant Discord>.webp
 *
 * Chaque auteur reçoit un compte à son pseudo, sans mot de passe, qui porte
 * son identifiant Discord : la personne le récupère en se connectant avec
 * Discord (ou, sans cette connexion, en s'inscrivant sous ce pseudo).
 * Les comptes de l'équipe ne se récupèrent que par Discord.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../src/config');
const { openDefault, now } = require('../src/db');
const forum = require('../src/forum');

const dir = process.argv[2];
const force = process.argv.includes('--force');
if (!dir) {
  console.error('Usage : node scripts/import-discord.js <dossier> [--force]');
  process.exit(1);
}
const read = (name, fallback) => {
  const file = path.join(dir, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
};
const data = read('messages.json', { channels: {}, users: {}, suggestions: [] });
const members = read('members.json', []);
const announcements = read('announcements.json', []);
const topics = read('topics.json', []);
// Relecture : ce qui a été écarté après vérification du texte et des images.
const review = read('review.json', {});
const dropThreads = new Set(review.dropThreads || []);
const dropPosts = new Set(review.dropPosts || []);
const dropImages = new Set(review.dropImages || []);
const retitle = review.titles || {};
const moves = review.moves || {};
// Réponse retenue comme solution, par sujet : { clé du sujet: identifiant du message }.
const solutions = review.solutions || {};
const dump = [];
// Réactions reçues sur Discord, par message : { identifiant: nombre }.
const reactionsOf = read('reactions.json', {});

const db = openDefault();
const uploadDir = path.join(config.dataDir, 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

if (!force && db.get('SELECT 1 AS x FROM threads LIMIT 1')) {
  console.error('Le forum contient déjà des sujets. Videz-le (scripts/reset-content.js) ou ajoutez --force.');
  process.exit(1);
}

/* ---------- Comptes ---------- */

// L'équipe : rôle (droits), insignes affichés et fonction. Comptes verrouillés,
// rendus à leur propriétaire par la connexion Discord uniquement.
const TEAM = {
  'Tom-MicroCoaster': { username: 'Tom', cover: 'topview-violet', role: 'admin', badges: ['founder', 'management'], title: 'Creator of MicroCoaster' },
  Tristan: { role: 'admin', badges: ['management', 'developer'], title: 'Tech & Development' },
  Gabriel: { role: 'support', badges: ['team'], title: 'Website & Communication' },
  Verena: { role: 'moderator', badges: ['team'], title: 'YouTube & Moderation' },
  ChrisKtheProducer: { role: 'support', badges: ['team'], title: 'Support' },
  Corentin: { role: 'moderator', badges: ['team'], title: 'Developer' },
};
// Jamais repris : comptes supprimés, robots, anciens membres de l'équipe partis.
const SKIP = /^(deleted user|tim|guessthecoaster|microcoaster|microcoaster bot)$/i;

const firstLine = (name) => String(name || '').split('\n')[0].trim();
/** Pseudo Discord sans ses décorations : « Tristan [IM BACK] » → « Tristan ». */
const bare = (name) => firstLine(name).replace(/\s*\[[^\]]*\]\s*$/g, '').replace(/^@/, '').trim();

function usernameFor(display) {
  // « Brent • champ_coasters », « Nom (École) », « Pseudo/autre » : on garde le premier nom.
  let base = (display.split(/\s*[/•(|]/)[0].trim() || display)
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_ -]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 20)
    .replace(/[_-]+$/, '');
  if (base.length < 3) base = `rider_${crypto.createHash('sha1').update(display).digest('hex').slice(0, 6)}`;
  return base;
}

const uidOf = new Map(); // pseudo nu → { uid, av }
for (const [who, info] of Object.entries(data.users || {})) if (info && info.uid) uidOf.set(bare(who), info);
for (const m of members) if (m.uid && !uidOf.has(bare(m.name))) uidOf.set(bare(m.name), { uid: m.uid });
const rolesOf = new Map(members.map((m) => [bare(m.name), m.roles || []]));

let avatarCount = 0;
function avatarFor(uid, userId, at) {
  const file = uid && path.join(dir, 'avatars', `${uid}.webp`);
  if (!file || !fs.existsSync(file)) return null;
  const name = `${crypto.randomBytes(12).toString('base64url')}.webp`;
  fs.copyFileSync(file, path.join(uploadDir, name));
  db.run('INSERT INTO uploads (user_id, filename, size, created_at) VALUES (?, ?, ?, ?)', userId, name, fs.statSync(file).size, at);
  avatarCount++;
  return name;
}

const accounts = new Map();
/** Compte du forum d'un pseudo Discord, créé au besoin. */
function account(display, at = now()) {
  const name = bare(display);
  if (!name || SKIP.test(name)) return null;
  if (accounts.has(name)) return accounts.get(name);
  const team = TEAM[name];
  const username = team ? team.username || name : usernameFor(name);
  const info = uidOf.get(name) || {};
  const roles = rolesOf.get(name) || [];
  const badges = ['discord', ...(team ? team.badges : []), ...['creator', 'patreon', 'enthusiast'].filter((b) => roles.includes(b))];
  const role = team ? team.role : roles.includes('premium') ? 'premium' : 'member';
  let row = db.get('SELECT * FROM users WHERE username = ?', username);
  if (!row && info.uid) row = db.get('SELECT * FROM users WHERE discord_id = ?', info.uid);
  if (!row) {
    const id = db.insert(
      `INSERT INTO users (username, email, password_hash, role, badges, title, lang, discord_id, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, 'en', ?, ?, 0)`,
      username,
      `${username.toLowerCase()}@discord.invalid`,
      team ? 'locked' : 'unclaimed',
      role,
      badges.join(','),
      team ? team.title : '',
      info.uid || null,
      at
    );
    db.run('UPDATE users SET avatar = ?, cover = ? WHERE id = ?', avatarFor(info.uid, id, at), (team && team.cover) || null, id);
    row = db.get('SELECT * FROM users WHERE id = ?', id);
  } else {
    // Compte déjà là (celui qui administre le forum, par exemple) : on complète sans rien retirer.
    const imported = row.password_hash === 'unclaimed' || row.password_hash === 'locked';
    const merged = [...new Set([...String(row.badges || '').split(',').filter(Boolean), ...badges.filter((b) => b !== 'discord' || imported)])];
    const title = team ? team.title : '';
    db.run(
      "UPDATE users SET badges = ?, discord_id = COALESCE(discord_id, ?), title = CASE WHEN ? != '' THEN ? ELSE title END, created_at = MIN(created_at, ?) WHERE id = ?",
      merged.join(','),
      info.uid || null,
      title,
      title,
      at,
      row.id
    );
    if (!row.avatar) db.run('UPDATE users SET avatar = ? WHERE id = ?', avatarFor(info.uid, row.id, at), row.id);
    row = db.get('SELECT * FROM users WHERE id = ?', row.id);
  }
  accounts.set(name, row);
  return row;
}

/* ---------- Texte et images ---------- */

const seconds = (iso) => Math.floor(new Date(iso).getTime() / 1000) || now();

function tidy(text) {
  return String(text || '')
    .replace(/\|\|[\s\S]*?\|\|/g, '') // texte masqué de Discord (||…||) : ne pas le publier
    .replace(/\|{2,}/g, '')
    .replace(/[​‌‍⁠﻿]+/g, '')
    .replace(/<@&?\d+>/g, '')
    .replace(/<a?:\w+:\d+>/g, '')
    .replace(/(^|\s):[a-z0-9_~+-]{2,32}:(?=\s|$)/gi, '$1') // émojis du serveur, sans image hors de Discord
    .replace(/@(everyone|here)\b[ \t]*,?[ \t]*/gi, '')
    .replace(/@(Members|MicroCoaster™? Premium|MicroCoaster™? Patreon|Enthusiast|Warranty Active)\b[ \t]*/g, '')
    .replace(/@MicroCoaster Team/gi, 'The MicroCoaster Team')
    .replace(/Tom-MicroCoaster/g, 'Tom')
    .replace(/https?:\/\/(discord\.gg|discord(app)?\.com\/(channels|invite))\/\S+/g, '')
    .replace(/^(#{1,4} .*?),\s*$/gm, '$1')
    .replace(/^(- .*?),,\s*$/gm, '$1,')
    .replace(/@(?=[A-Za-z0-9_.-]{2})/g, '@​') // pas de mention ni de notification à l'import
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

let imageCount = 0;
let missingImages = 0;
function saveImage(key, user, at) {
  const file = path.join(dir, 'images', `${key}.webp`);
  if (!fs.existsSync(file)) {
    missingImages++;
    return null;
  }
  const name = `${crypto.randomBytes(12).toString('base64url')}.webp`;
  fs.copyFileSync(file, path.join(uploadDir, name));
  // Version allégée pour l'affichage dans le message ; l'originale s'ouvre au clic.
  const light = path.join(dir, 'images-m', `${key}.webp`);
  if (fs.existsSync(light)) fs.copyFileSync(light, path.join(uploadDir, name.replace(/\.webp$/, '.m.webp')));
  db.run('INSERT INTO uploads (user_id, filename, size, created_at) VALUES (?, ?, ?, ?)', user.id, name, fs.statSync(file).size, at);
  imageCount++;
  return `/uploads/${name}`;
}

const imageKeys = (channel, m) => (m.imgs || []).map((_, i) => `${channel}_${m.id}_${i}`).filter((key) => !dropImages.has(key));

/** Corps d'un message de forum à partir d'un ou de plusieurs messages Discord du même auteur. */
function bodyOf(channel, group, user, quote = '') {
  const at = seconds(group[0].time);
  const texts = group.map((m) => tidy(m.text)).filter(Boolean);
  const parts = [quote, texts.join('\n\n')];
  for (const m of group) {
    for (const key of imageKeys(channel, m)) {
      const url = saveImage(key, user, at);
      if (url) parts.push(`![Photo](${url})`);
    }
    for (const link of m.yt || []) {
      if (/watch\?v=|youtu\.be\//.test(link) && !parts.join('\n').includes(link)) parts.push(link);
    }
  }
  return parts.filter(Boolean).join('\n\n').slice(0, 19000);
}

const board = (slug) => db.get('SELECT * FROM forums WHERE slug = ?', slug);
const stats = { threads: 0, posts: 0 };

function thread(slug, user, title, body, label, at) {
  const target = board(slug);
  if (!target) throw new Error(`Forum introuvable : ${slug}`);
  stats.threads++;
  stats.posts++;
  return forum.createThread(db, { forum: target, user, title: title.slice(0, 120), body, label, at });
}
function reply(target, user, body, at) {
  stats.posts++;
  const made = forum.createPost(db, { thread: db.get('SELECT * FROM threads WHERE id = ?', target.id), user, body, at });
  return made && made.id;
}

/**
 * Publie une suite de messages Discord comme un sujet : les messages qui se
 * suivent du même auteur (moins de dix minutes d'écart) forment un seul
 * message, et une réponse à un message plus ancien le cite.
 */
function publish(channel, slug, title, label, messages) {
  const usable = messages.filter((m) => !m.bot && account(m.who, seconds(m.time)));
  const groups = [];
  for (const m of usable) {
    const last = groups[groups.length - 1];
    const sameAuthor = last && bare(last[0].who) === bare(m.who);
    const targetInGroup = last && last.some((x) => x.id === m.reply);
    if (sameAuthor && seconds(m.time) - seconds(last[last.length - 1].time) < 600 && (!m.reply || targetInGroup || m.reply === 'x')) last.push(m);
    else groups.push([m]);
  }
  const key = groups.length ? `${channel}:${groups[0][0].id}` : '';
  if (!key || dropThreads.has(key)) return null;
  title = retitle[key] || title;
  if (moves[key] && board(moves[key])) slug = moves[key];
  const record = { key, forum: slug, title, posts: [] };
  const wanted = solutions[key];
  let solved = null;
  const groupOf = new Map();
  groups.forEach((g, i) => g.forEach((m) => groupOf.set(m.id, i)));
  const byId = new Map(usable.map((m) => [m.id, m]));
  let target = null;
  let count = 0;
  groups.forEach((group, i) => {
    if (dropPosts.has(group[0].id)) return;
    const user = account(group[0].who);
    const at = seconds(group[0].time);
    let quote = '';
    const to = byId.get(group[0].reply);
    if (target && to && groupOf.get(to.id) !== i - 1 && groupOf.get(to.id) !== i) {
      const clean = tidy(to.text).replace(/\s+/g, ' ').replace(/[*_`>#]/g, '');
      const author = account(to.who);
      if (clean && author) quote = `> **${author.username}:** ${clean.slice(0, 160)}${clean.length > 160 ? '…' : ''}`;
    }
    const body = bodyOf(channel, group, user, quote);
    if (!body) return;
    record.posts.push({ id: group[0].id, who: user.username, text: group.map((m) => tidy(m.text)).filter(Boolean).join('\n'), images: group.flatMap((m) => imageKeys(channel, m)) });
    if (!target) target = thread(slug, user, title, body, label, at);
    else {
      const made = reply(target, user, body, at);
      if (wanted && group.some((m) => m.id === wanted)) solved = made;
    }
    count++;
  });
  if (target && solved) db.run('UPDATE threads SET solved_post_id = ? WHERE id = ?', solved, target.id);
  if (target) dump.push(record);
  return target ? { target, count } : null;
}

/* ---------- Annonces : un sujet par annonce, texte remis en page ---------- */

function importAnnouncements() {
  const real = (data.channels.announcements || []).map((m) => ({ day: m.time.slice(0, 10), time: m.time }));
  const exact = (time) => (real.find((m) => m.day === time.slice(0, 10)) || {}).time || time;
  const withImages = (body, keys, user, at) =>
    [body, ...(keys || []).map((key) => saveImage(key, user, at)).filter(Boolean).map((url) => `![Photo](${url})`)].join('\n\n');
  for (const a of announcements) {
    const at = seconds(exact(a.time));
    const user = account(a.who, at);
    if (!user) continue;
    const target = thread('annonces', user, a.title, withImages(a.body, a.imgs, user, at), 'news', at);
    for (const r of a.replies || []) {
      const rat = seconds(exact(r.time));
      const ruser = account(r.who, rat);
      if (ruser) reply(target, ruser, withImages(r.body, r.imgs, ruser, rat), rat);
    }
    if (a.pinned) db.run('UPDATE threads SET pinned = 1 WHERE id = ?', target.id);
  }
}

/* ---------- Salons de photos : un sujet par membre, avec les réponses reçues ---------- */

function importGalleries(channel, slug, titleOf, label) {
  const list = (data.channels[channel] || []).filter((m) => !m.bot && !m.sys);
  const byId = new Map(list.map((m) => [m.id, m]));
  const owner = new Map(); // message → pseudo du propriétaire de la galerie
  const galleries = new Map();
  const claim = (m, name) => {
    owner.set(m.id, name);
    if (!galleries.has(name)) galleries.set(name, []);
    galleries.get(name).push(m);
  };
  list.forEach((m, i) => {
    const name = bare(m.who);
    if (!name || SKIP.test(name)) return;
    const to = byId.get(m.reply);
    // Une photo postée en réponse à la galerie d'un autre y reste.
    if (m.imgs.length > 0) return claim(m, to && owner.has(to.id) ? owner.get(to.id) : name);
    if (to && owner.has(to.id)) return claim(m, owner.get(to.id));
    if (m.reply) return;
    // Légende ou suite : texte du même auteur juste après une de ses photos.
    const prev = list[i - 1];
    if (prev && owner.get(prev.id) === name && bare(prev.who) === name && seconds(m.time) - seconds(prev.time) < 300) return claim(m, name);
    // Légende écrite juste avant la photo.
    const next = list[i + 1];
    if (next && bare(next.who) === name && next.imgs.length > 0 && !next.reply && seconds(next.time) - seconds(m.time) < 180) claim(m, name);
  });
  for (const [name, messages] of galleries) {
    if (!messages.some((m) => m.imgs.length > 0 && bare(m.who) === name)) continue;
    const user = account(name, seconds(messages[0].time));
    if (!user) continue;
    // Le sujet s'ouvre sur un message du membre lui-même.
    const start = messages.findIndex((m) => bare(m.who) === name);
    publish(channel, slug, titleOf(user.username), label, messages.slice(start));
  }
}

/* ---------- Suggestions : un sujet par proposition, avec ses réponses ---------- */

function importSuggestions() {
  for (const s of data.suggestions || []) {
    // Dans un fil de proposition, la marque « OP » de l'auteur n'est pas une marque de robot.
    const messages = (s.messages || []).filter((m) => !m.sys).map((m) => ({ ...m, bot: false }));
    if (!s.title || messages.length === 0) continue;
    const title = s.title.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
    publish(`suggestions-${s.id}`, 'suggestions', title.charAt(0).toUpperCase() + title.slice(1), 'idea', messages);
  }
}

/* ---------- Discussion générale : les conversations triées en sujets ---------- */

function importTopics() {
  const index = {};
  for (const [name, list] of Object.entries(data.channels)) index[name] = new Map(list.map((m) => [m.id, m]));
  for (const t of topics) {
    const source = index[t.channel];
    if (!source || !board(t.forum)) continue;
    const messages = t.ids.map((id) => source.get(id)).filter(Boolean);
    const authors = new Set(messages.map((m) => bare(m.who)).filter((n) => n && !SKIP.test(n)));
    if (messages.length < 3 || authors.size < 2) continue;
    publish(t.channel, t.forum, t.title, forum.LABELS.includes(t.label) ? t.label : null, messages);
  }
}

const FIRST_POST = `UPDATE users SET created_at = (SELECT MIN(p.created_at) FROM posts p WHERE p.user_id = users.id)
  WHERE password_hash IN ('unclaimed', 'locked') AND EXISTS (SELECT 1 FROM posts p WHERE p.user_id = users.id)`;
const lastNotification = (db.get('SELECT MAX(id) AS id FROM notifications') || {}).id || 0;
db.tx(() => {
  // L'équipe et les membres à rôle existent même sans message.
  for (const name of Object.keys(TEAM)) account(name);
  for (const m of members) if ((m.roles || []).length > 0) account(m.name);
  importTopics();
  importSuggestions();
  importGalleries('pictures', 'realisations', (name) => `${name}'s coaster builds`, 'showcase');
  importGalleries('3d-printing', 'impression-3d', (name) => `${name}'s 3D prints`, 'showcase');
  importAnnouncements();
  // Réputation : les réactions reçues sur Discord, tous salons publics confondus.
  // On ne sait pas qui a réagi, donc seul le total du membre est repris.
  const earned = new Map();
  const everything = [...Object.values(data.channels).flat(), ...(data.suggestions || []).flatMap((s) => s.messages || [])];
  for (const m of everything) {
    const count = reactionsOf[m.id] || 0;
    const name = bare(m.who);
    if (count > 0 && accounts.has(name)) earned.set(name, (earned.get(name) || 0) + count);
  }
  for (const [name, count] of earned) db.run('UPDATE users SET reputation = ? WHERE id = ?', count, accounts.get(name).id);
  // Un compte repris existe depuis son premier message, pas depuis l'import.
  db.raw.exec(FIRST_POST);
  // Un import ne prévient personne et n'abonne personne.
  db.run('DELETE FROM notifications WHERE id > ?', lastNotification);
  db.raw.exec("DELETE FROM subscriptions WHERE user_id IN (SELECT id FROM users WHERE password_hash IN ('unclaimed', 'locked'))");
});

fs.writeFileSync(path.join(dir, 'review-input.json'), JSON.stringify(dump));
const all = [...accounts.values()];
console.log(
  `${stats.threads} sujets, ${stats.posts} messages, ${imageCount} images (${missingImages} absentes), ${avatarCount} avatars, ` +
    `${all.length} comptes dont ${all.filter((u) => u.password_hash === 'unclaimed').length} à récupérer.`
);
db.close();
