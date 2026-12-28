'use strict';

const fs = require('fs');
const path = require('path');
const MarkdownIt = require('markdown-it');
const config = require('./config');

/**
 * Rendu des messages. Le HTML brut est désactivé : tout ce qui sort d'ici
 * vient des règles de markdown-it, qui échappent le texte et filtrent les
 * schémas de lien. Les images ne sont affichées que si elles viennent des
 * envois du forum ; une image distante devient un simple lien, ce qui évite
 * qu'un message serve à pister les lecteurs.
 */
const md = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false });
// Liste d'autorisation : adresses web, courriel et liens internes. Tout autre
// protocole (steam:, ms-…:, etc.) ouvrirait un logiciel chez le lecteur.
md.validateLink = (url) => {
  const value = String(url).trim();
  return /^(https?:|mailto:)/i.test(value) || !/^[a-z][a-z0-9+.-]*:/i.test(value);
};
md.disable(['html_block', 'html_inline']);

const UPLOAD_SRC = /^\/uploads\/[a-zA-Z0-9_-]+\.(png|jpe?g|webp|gif)$/;
// Vidéo déposée sur le forum : lue par le lecteur du navigateur.
const VIDEO_SRC = /^\/uploads\/[a-zA-Z0-9_-]+\.mp4$/;
const MENTION = /^@([A-Za-z0-9_-]{3,20})/;

// Une image peut avoir une version allégée (nom.m.webp) : c'est elle qu'on
// affiche, l'originale s'ouvre au clic.
const lightCache = new Map();
function lightOf(src) {
  if (!lightCache.has(src)) {
    const light = src.replace(/\.webp$/, '.m.webp');
    const found = light !== src && fs.existsSync(path.join(config.dataDir, 'uploads', path.basename(light)));
    if (lightCache.size > 20000) lightCache.clear();
    lightCache.set(src, found ? light : src);
  }
  return lightCache.get(src);
}

// Taille d'un fichier WebP, lue dans son en-tête : elle réserve la place de
// l'image dans la page, qui ne saute plus quand la photo arrive.
const sizeCache = new Map();
function sizeOf(src) {
  if (!sizeCache.has(src)) {
    let size = null;
    try {
      const fd = fs.openSync(path.join(config.dataDir, 'uploads', path.basename(src)), 'r');
      const b = Buffer.alloc(32);
      fs.readSync(fd, b, 0, 32, 0);
      fs.closeSync(fd);
      if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
        const kind = b.toString('latin1', 12, 16);
        if (kind === 'VP8 ') size = [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
        else if (kind === 'VP8L') {
          const bits = b.readUInt32LE(21);
          size = [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
        } else if (kind === 'VP8X') size = [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
      }
    } catch {
      size = null;
    }
    if (size && (!size[0] || !size[1])) size = null;
    if (sizeCache.size > 20000) sizeCache.clear();
    sizeCache.set(src, size);
  }
  return sizeCache.get(src);
}
/** Attributs de taille, ramenés à la place qu'une image occupe dans un message. */
function sizeAttrs(src) {
  const size = sizeOf(src);
  if (!size) return '';
  const k = Math.min(1, 760 / size[0], 520 / size[1]);
  return ` class="sized" width="${Math.round(size[0] * k)}" height="${Math.round(size[1] * k)}"`;
}

md.renderer.rules.image = (tokens, idx) => {
  const token = tokens[idx];
  const src = token.attrGet('src') || '';
  const alt = md.utils.escapeHtml(token.content || '');
  if (VIDEO_SRC.test(src)) {
    // L'affiche porte le même nom que la vidéo, en .webp, quand elle existe.
    const poster = src.replace(/\.mp4$/, '.webp');
    const size = sizeAttrs(poster).replace(' class="sized"', '');
    const shown = size ? ` poster="${poster}"${size}` : '';
    return `<video class="md-video" controls preload="none" playsinline${shown} src="${src}"></video>`;
  }
  if (UPLOAD_SRC.test(src)) {
    return `<a class="md-img" href="${src}" target="_blank" rel="noopener"><img src="${lightOf(src)}"${sizeAttrs(lightOf(src))} alt="${alt}" loading="lazy" decoding="async"></a>`;
  }
  const safe = md.utils.escapeHtml(src);
  return md.validateLink(src)
    ? `<a href="${safe}" target="_blank" rel="nofollow noopener ugc">${alt || safe}</a>`
    : alt;
};

const defaultLinkOpen =
  md.renderer.rules.link_open || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const href = tokens[idx].attrGet('href') || '';
  if ((!href.startsWith('/') || href.startsWith('//')) && !href.startsWith('#')) {
    tokens[idx].attrSet('target', '_blank');
    tokens[idx].attrSet('rel', 'nofollow noopener ugc');
  }
  return defaultLinkOpen(tokens, idx, options, env, self);
};

// Les titres d'un message ne doivent pas concurrencer ceux de la page.
md.renderer.rules.heading_open = (tokens, idx) => `<h${Math.min(6, Number(tokens[idx].tag[1]) + 2)}>`;
md.renderer.rules.heading_close = (tokens, idx) => `</h${Math.min(6, Number(tokens[idx].tag[1]) + 2)}>`;

// Mentions : @pseudo devient un lien vers le profil et alimente env.mentions.
md.inline.ruler.before('emphasis', 'mention', (state, silent) => {
  if (state.src.charCodeAt(state.pos) !== 0x40) return false;
  if (state.pos > 0 && /[\w@/.]/.test(state.src[state.pos - 1])) return false;
  const match = MENTION.exec(state.src.slice(state.pos, state.pos + 22));
  if (!match) return false;
  if (!silent) {
    // Avec un annuaire, seuls les pseudos qui existent deviennent des liens.
    const found = state.env.exists ? state.env.exists(match[1]) : match[1];
    if (!found) return false;
    const name = match[1];
    if (state.env.mentions) state.env.mentions.add(name.toLowerCase());
    const open = state.push('link_open', 'a', 1);
    open.attrSet('href', `/u/${found}`);
    open.attrSet('class', 'mention');
    state.push('text', '', 0).content = `@${name}`;
    state.push('link_close', 'a', -1);
  }
  state.pos += match[0].length;
  return true;
});

// Vidéos : un lien YouTube seul dans son paragraphe devient une carte. La
// vidéo n'est chargée (depuis youtube-nocookie.com) qu'au clic du lecteur.
const YOUTUBE = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&#][^\s]*)?$/;
md.core.ruler.push('youtube', (state) => {
  const tokens = state.tokens;
  for (let i = 0; i + 2 < tokens.length; i++) {
    if (tokens[i].type !== 'paragraph_open' || tokens[i + 1].type !== 'inline') continue;
    const kids = tokens[i + 1].children || [];
    if (kids.length !== 3 || kids[0].type !== 'link_open' || kids[2].type !== 'link_close') continue;
    const match = YOUTUBE.exec(kids[0].attrGet('href') || '');
    if (!match) continue;
    const card = new state.Token('html_block', '', 0);
    card.content =
      `<a class="yt" href="https://www.youtube.com/watch?v=${match[1]}" data-yt="${match[1]}" target="_blank" rel="nofollow noopener ugc">` +
      '<span class="yt-play" aria-hidden="true"></span><span class="yt-label">YouTube</span></a>\n';
    tokens.splice(i, 3, card);
  }
});

/** Renvoie le HTML du message et les pseudos mentionnés, en minuscules. */
/** Un lien YouTube seul sur sa ligne devient son propre paragraphe, donc un lecteur. */
function isolateVideos(source) {
  if (!source.includes('youtu')) return source;
  let fenced = false;
  return source
    .split('\n')
    .map((line) => {
      if (/^\s{0,3}(```|~~~)/.test(line)) fenced = !fenced;
      return !fenced && YOUTUBE.test(line.trim()) ? `\n${line.trim()}\n` : line;
    })
    .join('\n');
}

/** `exists(pseudo)` (facultatif) renvoie le pseudo exact d'un membre, ou rien : un @inconnu reste du texte. */
function render(source, { exists = null } = {}) {
  const env = { mentions: new Set(), exists };
  const html = md.render(isolateVideos(String(source || '')), env);
  return { html, mentions: [...env.mentions] };
}

/** Extrait de texte sans mise en forme, pour les aperçus et la recherche. */
function excerpt(source, length = 180) {
  // Entrée bornée et motifs à longueur limitée : sans cela, un message fait
  // de milliers de « [ » coûte un temps quadratique à chaque affichage.
  const text = String(source || '')
    .slice(0, Math.max(2000, length * 8))
    .replace(/```[\s\S]{0,4000}?```/g, ' ')
    .replace(/!\[[^\]\n]{0,300}\]\([^)\n]{0,500}\)/g, ' ')
    .replace(/\[([^\]\n]{0,300})\]\([^)\n]{0,500}\)/g, '$1')
    .replace(/^>.*$/gm, ' ')
    .replace(/<\/?[a-z][^>\n]{0,200}>/gi, ' ')
    .replace(/https?:\/\/\S{1,500}/g, ' ')
    .replace(/^\s{0,8}(?:[-+*]|\d{1,3}[.)])\s+/gm, '')
    .replace(/[#*_`~>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > length ? text.slice(0, length - 1).trimEnd() + '…' : text;
}

module.exports = { render, excerpt };
