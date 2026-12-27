'use strict';

/**
 * Reprend les salons de projets du serveur Discord « Coaster Printing Central »
 * dans le forum « Projets de la communauté » : un salon, un sujet.
 *   node scripts/import-cpc.js data/cpc [--force]
 * À lancer après scripts/import-discord.js (il ajoute sa réputation à la sienne).
 *
 * Le dossier contient :
 *   part-*.json   { channels: { salon: [messages] }, users: { pseudo: { uid, av } } }
 *   titles.json   { salon: "Titre du sujet" } (facultatif)
 *   review.json   { dropThreads: [salon], dropImages: [clé] } (facultatif)
 *   images/, images-m/   <salon>_<message>_<n>.webp
 *   videos/              <salon>_<message>_v<n>.mp4 et son affiche .webp
 *   avatars/             <identifiant Discord>.webp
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
  console.error('Usage : node scripts/import-cpc.js <dossier> [--force]');
  process.exit(1);
}
const read = (name, fallback) => {
  const file = path.join(dir, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
};
const channels = {};
const users = {};
for (const name of fs.readdirSync(dir).filter((f) => /^part-.*\.json$/.test(f)).sort()) {
  const part = read(name, {});
  Object.assign(channels, part.channels || {});
  Object.assign(users, part.users || {});
}
const titles = read('titles.json', {});
const review = read('review.json', {});
const dropThreads = new Set(review.dropThreads || []);
const dropImages = new Set(review.dropImages || []);

const db = openDefault();
const uploadDir = path.join(config.dataDir, 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
const board = db.get("SELECT * FROM forums WHERE slug = 'creations'");
if (!board) {
  console.error('Forum « creations » introuvable.');
  process.exit(1);
}
if (!force && db.get('SELECT 1 AS x FROM threads WHERE forum_id = ? LIMIT 1', board.id)) {
  console.error('Ce forum contient déjà des sujets. Videz-le ou ajoutez --force.');
  process.exit(1);
}

/* ---------- Comptes ---------- */

const SKIP = /^(deleted user|.*\bbot\b.*|mee6|dyno|carl-bot|guessthecoaster)$/i;
const firstLine = (name) => String(name || '').split('\n')[0].trim();
const bare = (name) => firstLine(name).replace(/^@/, '').trim();
/** Nom du fichier d'un salon : sans les caractères que Windows refuse. */
const fileKey = (name) => name.replace(/[’⚡🅱]/gu, (c) => (c === '🅱' ? 'b' : ''));

function usernameFor(display) {
  let base = (display.split(/\s*[/•(|[]/)[0].trim() || display)
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_ -]/g, '')
    .trim()
    .replace(/\s+/g, '_');
  // Trop long : on coupe à la fin d'un mot plutôt qu'au milieu.
  if (base.length > 20) base = base.slice(0, 21).replace(/_[^_]*$/, '') || base.slice(0, 20);
  base = base.slice(0, 20).replace(/[_-]+$/, '');
  if (base.length < 3) base = `rider_${crypto.createHash('sha1').update(display).digest('hex').slice(0, 6)}`;
  return base;
}

/** Copie sans doubler la place sur le disque quand c'est possible. */
function place(from, name) {
  const to = path.join(uploadDir, name);
  try {
    fs.linkSync(from, to);
  } catch {
    fs.copyFileSync(from, to);
  }
}
const fresh = (ext) => `${crypto.randomBytes(12).toString('base64url')}.${ext}`;

let avatarCount = 0;
function avatarFor(uid, userId, at) {
  const file = uid && path.join(dir, 'avatars', `${uid}.webp`);
  if (!file || !fs.existsSync(file)) return null;
  const name = fresh('webp');
  place(file, name);
  db.run('INSERT INTO uploads (user_id, filename, size, created_at) VALUES (?, ?, ?, ?)', userId, name, fs.statSync(file).size, at);
  avatarCount++;
  return name;
}

const accounts = new Map();
let created = 0;
function account(display, at = now()) {
  const name = bare(display);
  if (!name || SKIP.test(name)) return null;
  if (accounts.has(name)) return accounts.get(name);
  const info = users[display] || users[name] || {};
  let row = info.uid ? db.get('SELECT * FROM users WHERE discord_id = ?', info.uid) : null;
  let username = usernameFor(name);
  if (!row) {
    // Un pseudo déjà pris par quelqu'un d'autre : on ne fusionne pas deux personnes.
    const taken = db.get('SELECT * FROM users WHERE username = ? COLLATE NOCASE', username);
    if (taken && !taken.discord_id && (taken.password_hash === 'unclaimed')) row = taken;
    else if (taken) username = `${username.slice(0, 16)}_${String(info.uid || crypto.createHash('sha1').update(name).digest('hex')).slice(-3)}`;
  }
  if (!row) {
    const id = db.insert(
      `INSERT INTO users (username, email, password_hash, role, badges, title, lang, discord_id, created_at, last_seen_at)
       VALUES (?, ?, 'unclaimed', 'member', 'discord', '', 'en', ?, ?, 0)`,
      username,
      `${username.toLowerCase()}@discord.invalid`,
      info.uid || null,
      at
    );
    db.run('UPDATE users SET avatar = ? WHERE id = ?', avatarFor(info.uid, id, at), id);
    row = db.get('SELECT * FROM users WHERE id = ?', id);
    created++;
  } else {
    db.run('UPDATE users SET discord_id = COALESCE(discord_id, ?), created_at = MIN(created_at, ?) WHERE id = ?', info.uid || null, at, row.id);
    if (!row.avatar) db.run('UPDATE users SET avatar = ? WHERE id = ?', avatarFor(info.uid, row.id, at), row.id);
  }
  accounts.set(name, row);
  return row;
}

/* ---------- Texte, images, vidéos ---------- */

const seconds = (iso) => Math.floor(new Date(iso).getTime() / 1000) || now();

function tidy(text) {
  return String(text || '')
    .replace(/\|\|[\s\S]*?\|\|/g, '')
    .replace(/\|{2,}/g, '')
    .replace(/[​‌‍⁠﻿]+/g, '')
    .replace(/<@&?\d+>/g, '')
    .replace(/<a?:\w+:\d+>/g, '')
    .replace(/(^|\s):[a-z0-9_~+-]{2,32}:(?=\s|$)/gi, '$1')
    .replace(/@(everyone|here)\b[ \t]*,?[ \t]*/gi, '')
    .replace(/https?:\/\/(discord\.gg|discord(app)?\.com\/(channels|invite))\/\S+/g, '')
    .replace(/https?:\/\/(cdn|media)\.discordapp\.(com|net)\/\S+/g, '')
    .replace(/https?:\/\/tenor\.com\/\S+/g, '')
    .replace(/@(?=[A-Za-z0-9_.-]{2})/g, '@​')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

let imageCount = 0;
let videoCount = 0;
let missing = 0;
function saveImage(key, user, at) {
  const file = path.join(dir, 'images', `${key}.webp`);
  if (!fs.existsSync(file)) {
    missing++;
    return null;
  }
  const name = fresh('webp');
  place(file, name);
  const light = path.join(dir, 'images-m', `${key}.webp`);
  if (fs.existsSync(light)) place(light, name.replace(/\.webp$/, '.m.webp'));
  db.run('INSERT INTO uploads (user_id, filename, size, created_at) VALUES (?, ?, ?, ?)', user.id, name, fs.statSync(file).size, at);
  imageCount++;
  return `/uploads/${name}`;
}
function saveVideo(key, user, at) {
  const file = path.join(dir, 'videos', `${key}.mp4`);
  if (!fs.existsSync(file)) {
    missing++;
    return null;
  }
  const name = fresh('mp4');
  place(file, name);
  const poster = path.join(dir, 'videos', `${key}.webp`);
  if (fs.existsSync(poster)) place(poster, name.replace(/\.mp4$/, '.webp'));
  db.run('INSERT INTO uploads (user_id, filename, size, created_at) VALUES (?, ?, ?, ?)', user.id, name, fs.statSync(file).size, at);
  videoCount++;
  return `/uploads/${name}`;
}

function bodyOf(channel, group, user, quote) {
  const at = seconds(group[0].time);
  const base = fileKey(channel);
  const parts = [quote, group.map((m) => tidy(m.text)).filter(Boolean).join('\n\n')];
  for (const m of group) {
    (m.imgs || []).forEach((_, i) => {
      const key = `${base}_${m.id}_${i}`;
      const url = dropImages.has(key) ? null : saveImage(key, user, at);
      if (url) parts.push(`![Photo](${url})`);
    });
    (m.vids || []).forEach((_, i) => {
      const url = saveVideo(`${base}_${m.id}_v${i}`, user, at);
      if (url) parts.push(`![Video](${url})`);
    });
    for (const link of m.yt || []) {
      if (/watch\?v=|youtu\.be\/|shorts\//.test(link) && !parts.join('\n').includes(link)) parts.push(link);
    }
  }
  return parts.filter(Boolean).join('\n\n').slice(0, 19000);
}

/** « bradys-launch-coaster » → « Bradys launch coaster », faute de titre relu. */
function titleFor(channel) {
  if (titles[channel]) return titles[channel];
  const text = channel.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/* ---------- Publication ---------- */

const stats = { threads: 0, posts: 0 };
const earned = new Map();
const lastNotification = (db.get('SELECT MAX(id) AS id FROM notifications') || {}).id || 0;

function publish(channel, messages) {
  const usable = messages.filter((m) => !m.bot && !m.sys && account(m.who, seconds(m.time)));
  const byId = new Map(usable.map((m) => [m.id, m]));
  const groups = [];
  for (const m of usable) {
    const last = groups[groups.length - 1];
    const same = last && bare(last[0].who) === bare(m.who);
    const inGroup = last && last.some((x) => x.id === m.reply);
    if (same && seconds(m.time) - seconds(last[last.length - 1].time) < 600 && (!m.reply || inGroup) && last.length < 40) last.push(m);
    else groups.push([m]);
  }
  // Le sujet appartient à la personne qui anime le salon : celle qui y écrit le plus.
  const count = new Map();
  for (const m of usable) count.set(bare(m.who), (count.get(bare(m.who)) || 0) + 1);
  const owner = [...count].sort((a, b) => b[1] - a[1])[0];
  if (!owner) return;
  // Il s'ouvre sur son premier message : ce qui précède vient d'autres personnes.
  let start = groups.findIndex((g) => bare(g[0].who) === owner[0]);
  if (start < 0 || start > 5) start = 0;
  const groupOf = new Map();
  groups.forEach((g, i) => g.forEach((m) => groupOf.set(m.id, i)));
  let target = null;
  groups.forEach((group, i) => {
    if (i < start) return;
    const user = account(group[0].who);
    const at = seconds(group[0].time);
    let quote = '';
    const replied = group.find((m) => m.reply && byId.has(m.reply) && groupOf.get(m.reply) !== i);
    if (target && replied && groupOf.get(replied.reply) >= start && groupOf.get(replied.reply) !== i - 1) {
      const source = byId.get(replied.reply);
      const clean = tidy(source.text).replace(/\s+/g, ' ');
      const author = account(source.who);
      if (clean && author) quote = `> **${author.username}:** ${clean.slice(0, 160)}${clean.length > 160 ? '…' : ''}`;
    }
    const body = bodyOf(channel, group, user, quote);
    if (!body) return;
    if (!target) {
      target = forum.createThread(db, { forum: board, user, title: titleFor(channel).slice(0, 120), body, label: 'showcase', at });
      stats.threads++;
    } else {
      forum.createPost(db, { thread: db.get('SELECT * FROM threads WHERE id = ?', target.id), user, body, at });
    }
    stats.posts++;
    for (const m of group) if (m.rx > 0) earned.set(user.id, (earned.get(user.id) || 0) + m.rx);
  });
  // Le sujet est au nom de la personne qui tient le salon, même si quelqu'un d'autre a écrit en premier.
  if (target) db.run('UPDATE threads SET user_id = ? WHERE id = ?', account(owner[0]).id, target.id);
}

db.tx(() => {
  // Du plus ancien salon au plus récent, pour que la liste suive l'activité réelle.
  const order = Object.keys(channels)
    .filter((name) => !dropThreads.has(name) && channels[name].length)
    .sort((a, b) => seconds(channels[a].at(-1).time) - seconds(channels[b].at(-1).time));
  for (const name of order) publish(name, channels[name]);
  for (const [id, n] of earned) db.run('UPDATE users SET reputation = reputation + ? WHERE id = ?', n, id);
  db.run('DELETE FROM notifications WHERE id > ?', lastNotification);
  db.raw.exec("DELETE FROM subscriptions WHERE user_id IN (SELECT id FROM users WHERE password_hash IN ('unclaimed', 'locked'))");
});

console.log(
  `${stats.threads} sujets, ${stats.posts} messages, ${imageCount} images, ${videoCount} vidéos (${missing} fichiers absents), ` +
    `${avatarCount} avatars, ${accounts.size} personnes dont ${created} nouveaux comptes.`
);
db.close();
