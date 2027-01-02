'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const compression = require('compression');

const config = require('./config');
const auth = require('./auth');
const i18n = require('./i18n');
const view = require('./view');
const forum = require('./forum');
const { seed } = require('./seed');

/** Empreinte des fichiers statiques : l'adresse change quand le fichier change,
    ce qui permet de les mettre en cache un an sans jamais servir une vieille version. */
function assetVersions(dir) {
  const versions = {};
  for (const file of ['css/app.css', 'js/app.js', 'js/theme.js']) {
    try {
      const hash = crypto.createHash('sha1').update(fs.readFileSync(path.join(dir, file))).digest('hex');
      versions[file] = `/${file}?v=${hash.slice(0, 10)}`;
    } catch {
      versions[file] = `/${file}`;
    }
  }
  return versions;
}

function createApp(db, options = {}) {
  // La couleur d'un pseudo suit le rôle, sauf pour les membres qui portent un
  // insigne donné par l'équipe : leur liste est courte, on la garde en mémoire.
  const TONES = ['management', 'team', 'creator', 'patreon', 'enthusiast'];
  let tones = new Map();
  let names = new Map();
  let tonesAt = 0;
  const toneOf = (name) => {
    if (Date.now() - tonesAt > 30000) {
      tones = new Map();
      names = new Map();
      for (const u of db.all("SELECT username, display_name FROM users WHERE display_name IS NOT NULL AND display_name <> ''")) {
        names.set(u.username, u.display_name);
      }
      for (const u of db.all("SELECT username, badges FROM users WHERE badges NOT IN ('', 'discord')")) {
        const own = String(u.badges).split(',');
        const tone = TONES.find((t) => own.includes(t));
        if (tone) tones.set(u.username, tone);
      }
      tonesAt = Date.now();
    }
    return tones.get(name);
  };
  // Après un changement d'insigne, la couleur se met à jour sans attendre les 30 secondes.
  const resetTones = () => {
    tonesAt = 0;
  };
  /** Nom montré à l'écran : le nom d'affichage s'il existe, sinon le pseudo. */
  const shown = (name) => {
    toneOf(name);
    return names.get(name) || name;
  };
  const userClass = (name, role) => {
    const tone = toneOf(name);
    return `user role-${view.esc(role || 'member')}${tone ? ` tone-${tone}` : ''}`;
  };

  seed(db);
  const app = express();
  const publicDir = path.join(config.root, 'public');
  const uploadDir = path.join(config.dataDir, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });
  // En développement les empreintes sont recalculées à chaque page, pour voir ses modifications.
  const fixedAssets = assetVersions(publicDir);
  const currentAssets = () => (config.production ? fixedAssets : assetVersions(publicDir));

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  // Paramètres d'adresse simples : pas d'objets imbriqués (?q[x]=1) à traiter.
  app.set('query parser', 'simple');
  app.set('view engine', 'ejs');
  app.set('views', path.join(config.root, 'views'));
  if (config.production) app.set('view cache', true);
  app.locals.db = db;
  app.locals.uploadDir = uploadDir;
  app.locals.resetTones = resetTones;

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data: blob:; frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
    if (config.cookieSecure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  // Le flux temps réel ne doit pas être compressé : la compression le retiendrait.
  app.use(compression({ filter: (req, res) => req.path !== '/live' && compression.filter(req, res) }));

  app.use(
    express.static(publicDir, {
      index: false,
      setHeaders(res, file) {
        const versioned = res.req.query.v || file.endsWith('.woff2');
        res.set('Cache-Control', versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
        // Express 4 ne connaît pas ce format et le servirait comme un fichier à télécharger.
        if (file.endsWith('.avif')) res.type('image/avif');
      },
    })
  );
  // Les envois des membres : servis tels quels, jamais interprétés comme une page.
  app.use(
    '/uploads',
    express.static(uploadDir, {
      index: false,
      setHeaders(res) {
        res.set('Cache-Control', 'public, max-age=31536000, immutable');
        res.set('Content-Security-Policy', "default-src 'none'; sandbox");
      },
    })
  );

  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(express.json({ limit: '200kb' }));
  // Tout ce qui arrive est ramené à du texte propre : un objet à la place d'un
  // champ devient vide, et les caractères de contrôle (octet nul compris) sont
  // retirés. Ils cassaient la recherche et le flux Atom.
  // Sont retirés aussi les caractères invisibles ou qui inversent le sens du
  // texte (un titre fait d'espaces de largeur nulle passait pour un vrai titre).
  const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B\u2060\uFEFF\u202A-\u202E\u2066-\u2069\uFFFE\uFFFF]/g;
  const tidy = (value) => {
    if (typeof value === 'string') return value.replace(CONTROL, '');
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    return '';
  };
  const tidyAll = (source) => {
    const out = {};
    if (!source || typeof source !== 'object' || Array.isArray(source)) return out;
    for (const key of Object.keys(source)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      const value = source[key];
      out[key] = Array.isArray(value) ? value.map(tidy) : tidy(value);
    }
    return out;
  };
  app.use((req, res, next) => {
    req.body = tidyAll(req.body);
    const query = tidyAll(req.query);
    Object.defineProperty(req, 'query', { value: query, writable: true, configurable: true, enumerable: true });
    next();
  });
  app.use(auth.sessionMiddleware(db));
  // Une page vue par un membre connecté contient ses données : ni le navigateur
  // ni un cache intermédiaire ne la gardent.
  app.use((req, res, next) => {
    if (req.user) res.set('Cache-Control', 'private, no-store');
    next();
  });

  // Tout ce dont les vues ont besoin, préparé une fois par requête.
  app.use((req, res, next) => {
    const helpers = i18n.helpers(i18n.detect(req));
    req.t = helpers.t;
    req.lang = helpers.lang;
    Object.assign(res.locals, helpers, view, {
      user: req.user,
      csrf: req.csrf || '',
      path: req.path,
      req,
      assets: currentAssets(),
      links: config.links,
      isStaff: auth.isStaff(req.user),
      isMod: auth.isMod(req.user),
      rankOf: (role) => auth.rank({ role }),
      isAdmin: auth.isAdmin(req.user),
      unread: req.user ? forum.unreadCount(db, req.user.id) : 0,
      flash: null,
      title: null,
      nav: '',
      liveChannels: '',
      description: null,
      siteOrigin: config.publicUrl || `${req.protocol}://${req.get('host')}`,
      when: (s) => `<time datetime="${helpers.iso(s)}" title="${view.esc(helpers.fullDate(s))}">${view.esc(helpers.ago(s))}</time>`,
      userLink: (name, role) =>
        name
          ? `<a class="${userClass(name, role)}" href="/u/${view.esc(name)}">${view.esc(shown(name))}</a>`
          : `<span class="user">${view.esc(helpers.t('user.deleted'))}</span>`,
      // Le rôle (droits) d'abord, puis les insignes donnés par l'équipe. Un membre
      // de l'équipe sans droits d'administration porte quand même la pastille de l'équipe.
      userClass,
      shown,
      roleBadge: (role, badges) => {
        const extra = String(badges || '').split(',').filter((b) => view.BADGES.includes(b));
        const pill = (kind, label) =>
          `<span class="badge badge-${kind}" title="${view.esc(label)}">${view.medalIcon(kind)}<span>${view.esc(label)}</span></span>`;
        const out = [];
        if (extra.includes('founder')) out.push(pill('founder', helpers.t('badge.founder')));
        // Ce que la personne fait (fondateur, développeur) passe avant l'appartenance à l'équipe.
        if (extra.includes('developer')) out.push(pill('developer', helpers.t('badge.developer')));
        if (extra.includes('management')) out.push(pill('admin', helpers.t('badge.management')));
        else if (role === 'admin' || extra.includes('team')) out.push(pill('admin', helpers.t('role.admin')));
        // Dans l'équipe, on ne détaille pas qui modère et qui fait le support.
        const inTeam = extra.includes('management') || extra.includes('team');
        if (role && role !== 'member' && role !== 'admin' && !(inTeam && role !== 'premium')) out.push(pill(view.esc(role), helpers.t('role.' + role)));
        for (const b of extra) if (!['team', 'management', 'founder', 'developer'].includes(b)) out.push(pill(b, helpers.t('badge.' + b)));
        return out.join('');
      },
      labelChip: (label) =>
        label ? `<span class="label label-${view.esc(label)}">${view.esc(helpers.t('label.' + label))}</span>` : '',
      LABELS: forum.LABELS,
      REACTIONS: forum.REACTIONS,
    });
    if (req.cookies.flash) {
      try {
        res.locals.flash = JSON.parse(req.cookies.flash);
      } catch {
        /* message illisible : on l'oublie */
      }
      res.clearCookie('flash', { path: '/' });
    }
    /** Message affiché une fois, sur la page suivante. */
    res.flash = (type, key, params) => {
      res.cookie('flash', JSON.stringify({ type, text: req.t(key, params) }), {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.cookieSecure,
        path: '/',
        maxAge: 60000,
      });
    };
    next();
  });

  app.use(auth.csrfMiddleware);
  app.use(require('./routes/uploads')(db, uploadDir));

  app.use(require('./routes/discord')(db, options.discord));
  app.use(require('./routes/auth')(db));
  app.use(require('./routes/forums')(db));
  app.use(require('./routes/threads')(db));
  app.use(require('./routes/users')(db));
  app.use(require('./routes/tickets')(db));
  app.use(require('./routes/warranty')(db));
  app.use(require('./routes/admin')(db));

  app.use((req, res, next) => next(auth.httpError(404, 'error.not_found')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || (err.type === 'entity.too.large' ? 413 : 500);
    if (status >= 500) console.error(err);
    const t = req.t || ((key) => key);
    const key = err.key || (status === 413 ? 'error.too_large' : status >= 500 ? 'error.server' : 'error.bad_request');
    const message = t(key, err.params);
    if (res.headersSent) return res.end();
    res.status(status);
    if (req.xhr || req.path.startsWith('/api/') || req.is('json')) {
      return res.json({ error: message });
    }
    if (!res.locals.t) return res.type('text').send(message);
    res.render('error', { title: message, status, message });
  });

  return app;
}

module.exports = { createApp };
