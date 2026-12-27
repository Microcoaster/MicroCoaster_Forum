'use strict';

// Vérifie que chaque langue a les mêmes clés, paramètres et formes de pluriel
// que l'anglais. Usage : node scripts/check-locales.js [code]
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'locales');
const flat = (obj, prefix = '', out = {}) => {
  for (const [key, value] of Object.entries(obj)) {
    if (value && typeof value === 'object') flat(value, `${prefix}${key}.`, out);
    else out[prefix + key] = String(value);
  }
  return out;
};
const read = (code) => flat(JSON.parse(fs.readFileSync(path.join(dir, `${code}.json`), 'utf8')));
const params = (text) => (text.match(/\{\w+\}/g) || []).sort().join();
const count = (text, mark) => text.split(mark).length;

const base = read('en');
const only = process.argv[2];
let problems = 0;
for (const file of fs.readdirSync(dir)) {
  const code = file.replace('.json', '');
  if (code === 'en' || (only && code !== only)) continue;
  const other = read(code);
  for (const [key, text] of Object.entries(base)) {
    const mine = other[key];
    let why = '';
    if (mine === undefined) why = 'manquante';
    else if (!mine.trim()) why = 'vide';
    else if (params(mine) !== params(text)) why = `paramètres ${params(mine)} au lieu de ${params(text)}`;
    else if (count(mine, '|') !== count(text, '|')) why = 'formes singulier|pluriel';
    else if (key === 'home.marquee' && count(mine, ';') !== count(text, ';')) why = 'nombre de mots';
    if (why) {
      problems += 1;
      console.log(`${code}  ${key}  ${why}`);
    }
  }
  for (const key of Object.keys(other)) {
    if (!(key in base)) {
      problems += 1;
      console.log(`${code}  ${key}  en trop`);
    }
  }
}
console.log(problems ? `${problems} problème(s)` : 'Tout concorde.');
process.exit(problems ? 1 : 0);
