'use strict';

/**
 * Vide le forum de tout son contenu et de tous ses comptes, sauf ceux nommés :
 *   node scripts/reset-content.js --keep Tristan [--keep Autre] --yes
 *
 * Sert à repartir d'une base propre avant l'import du Discord : sujets,
 * messages, demandes de support, codes de garantie, fichiers envoyés et
 * comptes de démonstration disparaissent. La structure (catégories et forums)
 * est gardée. Une copie de la base est faite avant dans data/backup-<date>/.
 */
const fs = require('fs');
const path = require('path');
const config = require('../src/config');
const { openDefault } = require('../src/db');

const args = process.argv.slice(2);
const keep = args.flatMap((a, i) => (a === '--keep' && args[i + 1] ? [args[i + 1]] : []));
if (!args.includes('--yes') || keep.length === 0) {
  console.error('Usage : node scripts/reset-content.js --keep <pseudo> [--keep <pseudo>] --yes');
  process.exit(1);
}

const db = openDefault();
const uploadDir = path.join(config.dataDir, 'uploads');
const kept = keep.map((name) => db.get('SELECT id, username, avatar FROM users WHERE username = ?', name));
if (kept.some((row) => !row)) {
  console.error('Compte à garder introuvable. Rien n’a été modifié.');
  process.exit(1);
}

// Copie de sécurité : la base (avec son journal fusionné) et la liste des fichiers.
const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
const backupDir = path.join(config.dataDir, `backup-${stamp}`);
fs.mkdirSync(backupDir, { recursive: true });
db.raw.exec(`VACUUM INTO '${path.join(backupDir, 'forum.db').replace(/'/g, "''")}'`);
if (fs.existsSync(uploadDir)) fs.cpSync(uploadDir, path.join(backupDir, 'uploads'), { recursive: true });

const ids = kept.map((row) => row.id);
const marks = ids.map(() => '?').join(', ');
db.tx(() => {
  for (const table of ['reactions', 'thread_reads', 'subscriptions', 'notifications', 'reports', 'ticket_messages', 'tickets', 'mod_log', 'warranty_codes', 'uploads', 'search']) {
    db.raw.exec(`DELETE FROM ${table}`);
  }
  db.raw.exec('UPDATE forums SET last_thread_id = NULL, thread_count = 0, post_count = 0');
  db.raw.exec('DELETE FROM posts');
  db.raw.exec('DELETE FROM threads');
  db.run(`DELETE FROM sessions WHERE user_id NOT IN (${marks})`, ...ids);
  db.run(`DELETE FROM users WHERE id NOT IN (${marks})`, ...ids);
  db.run(`UPDATE users SET post_count = 0, thread_count = 0, reputation = 0, read_all_at = 0 WHERE id IN (${marks})`, ...ids);
});

// Fichiers envoyés : seuls les avatars des comptes gardés restent.
const avatars = new Set(kept.map((row) => row.avatar).filter(Boolean));
let removed = 0;
if (fs.existsSync(uploadDir)) {
  for (const name of fs.readdirSync(uploadDir)) {
    if (avatars.has(name)) continue;
    fs.rmSync(path.join(uploadDir, name), { recursive: true, force: true });
    removed++;
  }
}
console.log(`Base vidée. Comptes gardés : ${kept.map((r) => r.username).join(', ')}. ${removed} fichiers retirés. Copie : ${backupDir}`);
db.close();
