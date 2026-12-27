'use strict';

// Reprend les membres Premium du Discord : `node scripts/import-premium.js data/discord-premium.json`
// Le fichier est une liste de pseudos Discord. Chaque pseudo devient un compte à récupérer
// (ou retrouve celui créé par l'import des messages) et reçoit le rôle Premium, sans code à saisir.

const fs = require('fs');
const crypto = require('node:crypto');
const { openDefault, now } = require('../src/db');

const file = process.argv[2];
if (!file) {
  console.error('Usage : node scripts/import-premium.js <liste.json>');
  process.exit(1);
}
const names = JSON.parse(fs.readFileSync(file, 'utf8'));
const db = openDefault();

// Même règle que scripts/import-discord.js, pour retomber sur les mêmes comptes.
function usernameFor(display) {
  let base = display
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_ -]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 20)
    .replace(/[_-]+$/, '');
  if (base.length < 3) base = `membre_${crypto.createHash('sha1').update(display).digest('hex').slice(0, 6)}`;
  return base;
}

const done = { created: [], upgraded: [], kept: [] };
db.tx(() => {
  for (const display of names) {
    const username = usernameFor(String(display));
    const row = db.get('SELECT id, role FROM users WHERE username = ?', username);
    if (!row) {
      db.run(
        `INSERT INTO users (username, email, password_hash, role, title, lang, created_at, last_seen_at)
         VALUES (?, ?, 'unclaimed', 'premium', 'Discord', 'en', ?, ?)`,
        username,
        `${username.toLowerCase()}@discord.invalid`,
        now(),
        0 // jamais venu : ne doit pas apparaître « en ligne »
      );
      done.created.push(username);
    } else if (row.role === 'member') {
      db.run("UPDATE users SET role = 'premium' WHERE id = ?", row.id);
      done.upgraded.push(username);
    } else done.kept.push(`${username} (${row.role})`);
  }
});
console.log(`Créés : ${done.created.length} · passés Premium : ${done.upgraded.length} · inchangés : ${done.kept.length}`);
for (const [k, list] of Object.entries(done)) if (list.length) console.log(`${k}: ${list.join(', ')}`);
