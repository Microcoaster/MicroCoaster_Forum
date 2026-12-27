'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Une langue = un fichier dans locales/. L'ordre ci-dessous est celui du menu ;
// une langue sans fichier est simplement absente.
const NAMES = {
  fr: 'Français',
  en: 'English',
  de: 'Deutsch',
  'de-AT': 'Österreichisch',
  es: 'Español',
  it: 'Italiano',
  nl: 'Nederlands',
  pt: 'Português',
};
const LOCALE = { fr: 'fr-FR', en: 'en-GB', de: 'de-DE', 'de-AT': 'de-AT', es: 'es-ES', it: 'it-IT', nl: 'nl-NL', pt: 'pt-PT' };
const dir = path.join(__dirname, '..', 'locales');
const dict = {};
for (const code of Object.keys(NAMES)) {
  const file = path.join(dir, `${code}.json`);
  if (fs.existsSync(file)) dict[code] = flatten(JSON.parse(fs.readFileSync(file, 'utf8')));
}
const LANGS = Object.keys(dict);
// Noms et descriptions des forums dans les langues sans colonne en base :
// { texte anglais: { de, es, it, nl, pt } }. Un texte absent reste en anglais.
const NAMED = require('./names.json');
const plural = Object.fromEntries(LANGS.map((code) => [code, new Intl.PluralRules(LOCALE[code])]));

function flatten(obj, prefix = '', out = {}) {
  for (const [key, value] of Object.entries(obj)) {
    if (value && typeof value === 'object') flatten(value, `${prefix}${key}.`, out);
    else out[prefix + key] = value;
  }
  return out;
}

/**
 * Traduit une clé. `{nom}` est remplacé par le paramètre du même nom.
 * Une clé « a|b » choisit le singulier ou le pluriel d'après `count`.
 * Une clé inconnue est renvoyée telle quelle : mieux vaut un libellé brut
 * qu'une page en erreur.
 */
function translate(lang, key, params) {
  let text = dict[lang][key];
  if (text === undefined) text = dict.en[key];
  if (text === undefined) return key;
  if (params) {
    if (text.includes('|') && params.count !== undefined) {
      const forms = text.split('|');
      // Chaque langue a sa règle : le français met 0 et 1 au singulier, l'anglais seulement 1.
      text = plural[lang].select(params.count) === 'one' ? forms[0] : forms[1];
    }
    text = text.replace(/\{(\w+)\}/g, (m, name) => (params[name] !== undefined ? params[name] : m));
  }
  return text;
}

function detect(req) {
  if (req.user && LANGS.includes(req.user.lang)) return req.user.lang;
  if (LANGS.includes(req.cookies.lang)) return req.cookies.lang;
  // Sans choix enregistré, on suit les préférences du navigateur, dans l'ordre
  // de leurs poids (« de-AT,de;q=0.9,en;q=0.8 » donne l'allemand).
  const wanted = String(req.headers['accept-language'] || '')
    .toLowerCase()
    .split(',')
    .map((part) => {
      const [tag, q] = part.trim().split(';q=');
      return { tag, code: tag.slice(0, 2), q: q === undefined ? 1 : Number(q) || 0 };
    })
    .sort((a, b) => b.q - a.q);
  for (const { tag, code } of wanted) {
    // La variante régionale d'abord (« de-at »), puis la langue seule.
    const exact = LANGS.find((l) => l.toLowerCase() === tag);
    if (exact) return exact;
    if (LANGS.includes(code)) return code;
  }
  return 'en';
}

const each = (make) => Object.fromEntries(LANGS.map((code) => [code, make(LOCALE[code])]));
const zone = 'Europe/Paris';
const relative = each((l) => new Intl.RelativeTimeFormat(l, { numeric: 'auto' }));
const absolute = each((l) => new Intl.DateTimeFormat(l, { dateStyle: 'long', timeStyle: 'short', timeZone: zone }));
const dateOnly = each((l) => new Intl.DateTimeFormat(l, { dateStyle: 'medium', timeZone: zone }));
const numbers = each((l) => new Intl.NumberFormat(l));
const compact = each((l) => new Intl.NumberFormat(l, { notation: 'compact', maximumFractionDigits: 1 }));

const STEPS = [
  ['year', 31536000],
  ['month', 2592000],
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
];

function ago(lang, seconds) {
  const diff = seconds - Math.floor(Date.now() / 1000);
  const abs = Math.abs(diff);
  if (abs < 45) return translate(lang, 'time.now');
  for (const [unit, size] of STEPS) {
    if (abs >= size) return relative[lang].format(Math.round(diff / size), unit);
  }
  return relative[lang].format(Math.round(diff / 60), 'minute');
}

/** Fabrique les aides de traduction et de format liées à une langue. */
function helpers(lang) {
  return {
    lang,
    langs: LANGS.map((code) => ({ code, name: NAMES[code] })),
    t: (key, params) => translate(lang, key, params),
    ago: (s) => ago(lang, s),
    fullDate: (s) => absolute[lang].format(new Date(s * 1000)),
    shortDate: (s) => dateOnly[lang].format(new Date(s * 1000)),
    iso: (s) => new Date(s * 1000).toISOString(),
    num: (n) => numbers[lang].format(n || 0),
    compact: (n) => compact[lang].format(n || 0),
    /** Champ localisé d'une ligne : name_fr / name_en. */
    loc: (row, field) => {
      if (row[`${field}_${lang}`]) return row[`${field}_${lang}`];
      const en = row[`${field}_en`] || '';
      const known = NAMED[en];
      return (known && (known[lang] || known[lang.slice(0, 2)])) || en;
    },
  };
}

module.exports = { LANGS, NAMES, translate, detect, helpers };
