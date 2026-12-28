'use strict';

const { threadUrl } = require('./forum');

/* Icônes au trait, dessinées sur une grille de 24. Insérées en ligne :
   aucune requête de plus, et elles prennent la couleur du texte. */
const ICONS = {
  discord: '<path d="M8.2 6.6a13 13 0 0 1 7.6 0l1-1.8a15 15 0 0 1 3.6 1.5c1.7 3.300 2.200 6.900 1.800 10.500a15 15 0 0 1-4.500 2.300l-1-1.800M8.200 6.600l-1-1.800a15 15 0 0 0-3.600 1.500c-1.700 3.300-2.200 6.900-1.800 10.500a15 15 0 0 0 4.500 2.300l1-1.800M7 16.600c3.200 1.300 6.800 1.300 10 0"/><circle cx="9" cy="12" r="1.300"/><circle cx="15" cy="12" r="1.300"/>',
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.500 6.500h.01"/>',
  youtube: '<rect x="2" y="5" width="20" height="14" rx="4.500"/><path d="m10 9 5 3-5 3z"/>',
  github: '<path d="M15 22v-4a4.800 4.800 0 0 0-1-3.500c3 0 6-2 6-5.500.08-1.250-.27-2.480-1-3.500.28-1.150.28-2.350 0-3.500 0 0-1 0-3 1.500-2.640-.5-5.360-.5-8 0C6 2 5 2 5 2c-.3 1.150-.3 2.350 0 3.500A5.400 5.400 0 0 0 4 9c0 3.500 3 5.500 6 5.500-.39.490-.68 1.050-.85 1.650-.17.6-.22 1.230-.15 1.850v4"/><path d="M9 18c-4.510 2-5-2-7-2"/>',
  go: '<circle cx="12" cy="12" r="9"/><path d="M8.5 12h7M12.5 8.5 16 12l-3.5 3.5"/>',
  star: '<path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/>',
  // Distinctions du profil : tracés de la bibliothèque Lucide (licence ISC).
  // Logo Patreon officiel (tracé de Simple Icons, CC0), plein.
  patreon: '<path fill="currentColor" stroke="none" d="M22.957 7.21c-.004-3.064-2.391-5.576-5.191-6.482-3.478-1.125-8.064-.962-11.384.604C2.357 3.231 1.093 7.391 1.046 11.54c-.039 3.411.302 12.396 5.369 12.46 3.765.047 4.326-4.804 6.068-7.141 1.24-1.662 2.836-2.132 4.801-2.618 3.376-.836 5.678-3.501 5.673-7.031Z"/>',
  cpu: '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/>',
  hammer: '<path d="m15 12-8.373 8.373a1 1 0 1 1-3-3L12 9"/><path d="m18 15 4-4"/><path d="m21.5 11.5-1.914-1.914A2 2 0 0 1 19 8.172V7l-2.26-2.26a6 6 0 0 0-4.202-1.756L9 2.96l.92.82A6.18 6.18 0 0 1 12 8.4V10l2 2h1.172a2 2 0 0 1 1.414.586L18.5 14.5"/>',
  messages: '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
  solved: '<path d="M21.801 10A10 10 0 1 1 17 3.335"/><path d="m9 11 3 3L22 4"/>',
  thumb: '<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>',
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  megaphone: '<path d="M4 10v4h3l8 5V5L7 10z"/><path d="M18 9a4 4 0 0 1 0 6"/>',
  wave: '<path d="M7 11V5a1.5 1.5 0 0 1 3 0v5m0-1V4a1.5 1.5 0 0 1 3 0v6m0-4a1.5 1.5 0 0 1 3 0v6"/><path d="M16 9a1.5 1.5 0 0 1 3 0v6a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-3l-3-5a1.5 1.5 0 0 1 2.5-1.6L7 13"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.800 1-2.500A6 6 0 0 0 12 3z"/>',
  train: '<rect x="3" y="8" width="18" height="8" rx="3"/><circle cx="8" cy="18.500" r="1.500"/><circle cx="16" cy="18.500" r="1.500"/><path d="M7 8V5h5l2 3"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9M10 13h4"/>',
  track: '<path d="M2 18c4 0 5-12 10-12s6 12 10 12"/><path d="M6 13v6M12 6v13M18 13v6"/>',
  cube: '<path d="M12 3l8 4.500v9L12 21l-8-4.500v-9z"/><path d="M4 7.500l8 4.500 8-4.500M12 12v9"/>',
  bolt: '<path d="M13 3L5 13h6l-1 8 8-10h-6z"/>',
  gem: '<path d="M6.500 3.500h11l4 5.500L12 20.500 2.500 9z"/><path d="M2.500 9h19M9.500 3.500L8 9l4 11.500L16 9l-1.500-5.500"/>',
  switch: '<path d="M3 17h7c4 0 4-10 8-10h3"/><path d="M3 17h18"/><path d="M18 4l3 3-3 3"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.500 2.500M15.500 15.500L18 18M18 6l-2.500 2.500M8.500 15.500L6 18"/>',
  app: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 9h18M8 21h8"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M10 2v4M14 2v4M10 18v4M14 18v4M2 10h4M2 14h4M18 10h4M18 14h4"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.500"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.400-1 1-1 1.700M12 17v.500"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.500 3 14.500 0 18M12 3c-3 3.500-3 14.500 0 18"/>',
  coffee: '<path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M17 10h2a2 2 0 0 1 0 4h-2M8 3v3M12 3v3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
  ticket: '<path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
  users: '<circle cx="9" cy="8" r="3.500"/><path d="M2.500 20a6.500 6.500 0 0 1 13 0"/><path d="M16 4.700a3.500 3.500 0 0 1 0 6.600M18 14.500a6.500 6.500 0 0 1 3.500 5.500"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  shield: '<path d="M12 3l8 3v6c0 4.500-3.200 8-8 9-4.800-1-8-4.500-8-9V6z"/>',
  pin: '<path d="M9 3h6l-1 6 3 3H7l3-3z"/><path d="M12 12v9"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  check: '<path d="M4 12.500l5 5L20 6.500"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  reply: '<path d="M10 8L4 13l6 5v-3.500c5 0 8 1.500 10 5 0-6-3-10-10-10z"/>',
  quote: '<path d="M5 17V11a4 4 0 0 1 4-4M14 17V11a4 4 0 0 1 4-4"/><path d="M5 12h4v5H5zM14 12h4v5h-4z"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.500 6.500l4 4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  flag: '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>',
  eye: '<path d="M2 12s3.500-7 10-7 10 7 10 7-3.500 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.500l1.700 2.300 2.800-.500.800 2.700 2.700.800-.500 2.800 2.300 1.700-2.300 1.700.500 2.800-2.700.800-.800 2.700-2.800-.500-1.700 2.300-1.700-2.300-2.800.500-.800-2.700-2.700-.800.500-2.800L2.500 12l2.300-1.700-.500-2.800 2.700-.800.800-2.700 2.800.500z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.500 2.600 3.800 5.600 3.800 9s-1.300 6.400-3.800 9c-2.500-2.600-3.800-5.600-3.800-9S9.500 5.600 12 3z"/>',
  logout: '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4"/><path d="M15 16l4-4-4-4M19 12H9"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500L19 19M19 5l-1.500 1.500M6.500 17.500L5 19"/>',
  moon: '<path d="M20 14.500A8 8 0 0 1 9.500 4a8 8 0 1 0 10.500 10.500z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  bold: '<path d="M7 5h6a3.500 3.500 0 0 1 0 7H7zM7 12h7a3.500 3.500 0 0 1 0 7H7z"/>',
  italic: '<path d="M10 5h7M7 19h7M14 5l-4 14"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1"/><path d="M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"/>',
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.500" cy="6" r="1"/><circle cx="4.500" cy="12" r="1"/><circle cx="4.500" cy="18" r="1"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.500 14.500a4 4 0 0 0 7 0M9 9.500v.500M15 9.500v.500"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  star: '<path d="M12 3l2.700 5.800 6.300.800-4.600 4.300 1.200 6.200L12 17l-5.600 3.100 1.200-6.200L3 9.600l6.300-.800z"/>',
  book: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  move: '<path d="M3 7h6l2 2h10v10H3z"/><path d="M10 14h6M13.500 11.500L16 14l-2.500 2.500"/>',
  dots: '<circle cx="5" cy="12" r="1.500"/><circle cx="12" cy="12" r="1.500"/><circle cx="19" cy="12" r="1.500"/>',
};

const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function icon(name, cls = '') {
  const body = ICONS[name] || ICONS.chat;
  return `<svg class="icon${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

function hue(name) {
  let h = 0;
  for (const ch of String(name).toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) % 997;
  return h % 8;
}

/** Avatar : la photo envoyée, sinon les initiales sur une teinte tirée du pseudo. */
function avatar(username, file, size = 'md') {
  if (file) {
    return `<img class="avatar avatar-${size}" src="/uploads/${esc(file)}" alt="" loading="lazy" decoding="async">`;
  }
  const initials = String(username || '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '?';
  return `<span class="avatar avatar-${size} av-${hue(username)}" aria-hidden="true">${esc(initials)}</span>`;
}

const PHOTOS = require('../public/img/photos/manifest.json');
// Les photos sont servies avec un cache d'un an : chaque adresse porte donc une
// version tirée de la date du fichier, sinon une image remplacée sous le même
// nom resterait l'ancienne dans le navigateur.
const PHOTO_DIR = require('node:path').join(__dirname, '..', 'public', 'img', 'photos');
const PHOTO_V = {};
for (const [name, p] of Object.entries(PHOTOS)) {
  try {
    const file = require('node:path').join(PHOTO_DIR, `${name}-${p.widths[p.widths.length - 1]}.webp`);
    PHOTO_V[name] = Math.round(require('node:fs').statSync(file).mtimeMs / 1000).toString(36);
  } catch {
    PHOTO_V[name] = '0';
  }
}

/**
 * Photo du forum : AVIF puis WebP, plusieurs largeurs, dimensions connues
 * pour que la page ne saute pas au chargement.
 */
function photo(name, { alt = '', sizes = '100vw', cls = '', eager = false } = {}) {
  const p = PHOTOS[name];
  if (!p) return '';
  const set = (ext) => p.widths.map((w) => `/img/photos/${name}-${w}.${ext}?v=${PHOTO_V[name]} ${w}w`).join(', ');
  const largest = p.widths[p.widths.length - 1];
  const loading = eager ? 'fetchpriority="high"' : 'loading="lazy" decoding="async"';
  return (
    `<picture><source type="image/avif" srcset="${set('avif')}" sizes="${sizes}">` +
    `<img${cls ? ` class="${cls}"` : ''} src="/img/photos/${name}-${largest}.webp?v=${PHOTO_V[name]}" srcset="${set('webp')}" sizes="${sizes}" ` +
    `width="${p.w}" height="${p.h}" alt="${esc(alt)}" ${loading}></picture>`
  );
}

/** Vignette carrée d'une photo, pour les lignes de forum. */
function thumb(name) {
  if (!PHOTOS[name]) return '';
  return (
    `<picture><source type="image/avif" srcset="/img/photos/${name}-t.avif?v=${PHOTO_V[name]}">` +
    `<img src="/img/photos/${name}-t.webp?v=${PHOTO_V[name]}" width="144" height="144" alt="" loading="lazy" decoding="async"></picture>`
  );
}

// Photo associée à chaque forum de la structure de départ. Un forum créé
// ensuite depuis l'administration garde son icône.
const FORUM_PHOTOS = {
  annonces: 'crest',
  presentations: 'tall-front',
  suggestions: 'parts',
  founders: 'founders',
  zephyr: 'closeup',
  legacy: 'legacy-loop',
  circuits: 'coaster-orange',
  'impression-3d': 'w-overview',
  propulsion: 't-launch',
  'switch-track': 'switch',
  effets: 'c-lights',
  'web-app': 'topview',
  firmware: 't-pcb',
  realisations: 'c-window',
  creations: 'c-cpc',
  entraide: 'c-bench',
  parcs: 'c-park',
  'hors-sujet': 'model',
};
const forumPhoto = (slug) => FORUM_PHOTOS[slug] || null;

// Photos prêtées par des membres : leur pseudo est affiché avec l'image.
const CREDITS = {
  'c-themed': 'Articoussy',
  'c-cpc': 'Jon_Mendenhall',
  'c-stage': 'vardex',
  'c-park': 'CrazyThijs199',
  'c-lights': 'DanskVRGaming',
  'c-bench': 'Alex',
  'c-build': 'De_Dutch_man',
  'c-window': 'PVV3202',
};
const credit = (name) => CREDITS[name] || '';

// Insignes : le rôle d'abord, puis ce que le membre a gagné sur le forum.
const ROLE_ICON = { moderator: 'shield', support: 'help', premium: 'gem', creator: 'camera', enthusiast: 'bolt', founder: 'star', patreon: 'patreon', developer: 'cpu' };
// Insignes que l'équipe peut donner à un membre, en plus de son rôle.
const BADGES = ['founder', 'management', 'team', 'developer', 'creator', 'patreon', 'enthusiast'];

function medalIcon(kind) {
  if (kind === 'admin' || kind === 'management') return '<img src="/img/emblem-192.webp?v=3" alt="" width="20" height="20">';
  const earned = { pioneer: 'award', solver: 'solved', builder: 'hammer', voice: 'messages', liked: 'thumb' };
  return icon(ROLE_ICON[kind] || earned[kind] || 'user');
}

/** Liste des insignes d'un membre : [{ kind, role }] du plus important au plus courant. */
function medalsFor(member, solved = 0) {
  const list = [];
  const badges = String(member.badges || '').split(',');
  const team = member.role === 'admin' || badges.includes('team') || badges.includes('management');
  if (badges.includes('founder')) list.push({ kind: 'founder' });
  // L'équipe porte un seul médaillon, sans détailler qui modère ou fait le support.
  if (badges.includes('developer')) list.push({ kind: 'developer' });
  if (team) list.push({ kind: badges.includes('management') ? 'management' : 'admin', role: true });
  else if (member.role && member.role !== 'member') list.push({ kind: member.role, role: true });
  if (team && member.role === 'premium') list.push({ kind: 'premium', role: true });
  for (const b of ['creator', 'patreon', 'enthusiast']) if (badges.includes(b)) list.push({ kind: b });
  if (member.id && member.id <= 100) list.push({ kind: 'pioneer' });
  if (solved > 0) list.push({ kind: 'solver' });
  if (member.thread_count >= 3) list.push({ kind: 'builder' });
  if (member.post_count >= 5) list.push({ kind: 'voice' });
  if (member.reputation >= 5) list.push({ kind: 'liked' });
  return list;
}

// Bannière de profil : une photo du train, toujours la même pour un membre donné.
// Une bannière sur deux vient du train Zephyr (recoloré), l'autre des rails de couleur.
const COVERS = ['side-ember', 'cover-purple', 'topshot-crimson', 'cover-green', 'topview-violet', 'cover-pink', 'bottom-gold', 'cover-orange', 'crest-blue', 'cover-blue'];
// Le membre peut en choisir une dans ses réglages ; sinon elle découle du pseudo.
const COVER_CHOICES = [...COVERS, 'topshot', 'side', 'crest', 'model', 'launch-dark'].filter((name) => PHOTOS[name]);
const coverFor = (name, chosen) => (COVER_CHOICES.includes(chosen) ? chosen : COVERS[hue(name) % COVERS.length]);

/** Fenêtre de pagination : 1 … 4 5 [6] 7 8 … 20. */
function pages(current, total) {
  if (total <= 1) return [];
  const out = [];
  const add = (n) => out.push(n);
  const from = Math.max(2, current - 2);
  const to = Math.min(total - 1, current + 2);
  add(1);
  if (from > 2) add(null);
  for (let n = from; n <= to; n++) add(n);
  if (to < total - 1) add(null);
  add(total);
  return out;
}

/** Reconstruit l'URL courante avec d'autres paramètres ; `null` retire la clé. */
function withQuery(req, changes) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(req.query)) {
    if (typeof value === 'string') query.set(key, value);
  }
  for (const [key, value] of Object.entries(changes)) {
    if (value === null || value === undefined || value === '') query.delete(key);
    else query.set(key, String(value));
  }
  const text = query.toString();
  // `basePath` : l'adresse de la page affichée quand elle diffère de celle de la
  // requête (un sujet réaffiché après une réponse refusée, envoyée à /reply).
  return (req.basePath || req.path) + (text ? `?${text}` : '');
}

module.exports = { icon, avatar, photo, thumb, forumPhoto, credit, medalIcon,
  BADGES, medalsFor, coverFor, COVER_CHOICES, pages, withQuery, esc, threadUrl, ICON_NAMES: Object.keys(ICONS) };
