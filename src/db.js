'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

/**
 * Ouvre la base et renvoie une petite façade : requêtes préparées mises en
 * cache, transactions imbriquables. SQLite tourne dans le processus, donc
 * chaque requête coûte quelques microsecondes et il n'y a pas d'aller-retour
 * réseau à attendre.
 */
function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA cache_size = -16000;
    PRAGMA temp_store = MEMORY;
  `);
  raw.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  // Colonnes ajoutées après la première version : une base existante les reçoit ici.
  const columns = raw.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!columns.includes('cover')) raw.exec('ALTER TABLE users ADD COLUMN cover TEXT');
  if (!columns.includes('display_name')) raw.exec('ALTER TABLE users ADD COLUMN display_name TEXT');
  if (!columns.includes('discord_id')) raw.exec('ALTER TABLE users ADD COLUMN discord_id TEXT');
  raw.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_discord ON users(discord_id) WHERE discord_id IS NOT NULL');
  if (!columns.includes('badges')) raw.exec("ALTER TABLE users ADD COLUMN badges TEXT NOT NULL DEFAULT ''");

  const cache = new Map();
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (!s) {
      s = raw.prepare(sql);
      cache.set(sql, s);
    }
    return s;
  };

  let depth = 0;
  const db = {
    raw,
    get: (sql, ...p) => stmt(sql).get(...p),
    all: (sql, ...p) => stmt(sql).all(...p),
    run: (sql, ...p) => stmt(sql).run(...p),
    /** Insère et renvoie l'identifiant créé. */
    insert: (sql, ...p) => Number(stmt(sql).run(...p).lastInsertRowid),
    tx(fn) {
      if (depth > 0) return fn();
      raw.exec('BEGIN IMMEDIATE');
      depth++;
      try {
        const result = fn();
        raw.exec('COMMIT');
        return result;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      } finally {
        depth--;
      }
    },
    close() {
      cache.clear();
      raw.close();
    },
  };
  return db;
}

const now = () => Math.floor(Date.now() / 1000);

module.exports = {
  open,
  now,
  openDefault: () => open(config.dbFile || path.join(config.dataDir, 'forum.db')),
};
