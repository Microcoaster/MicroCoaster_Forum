'use strict';

const crypto = require('node:crypto');
const { now } = require('./db');

// Sans 0/O, 1/I/L ni U : un code recopié à la main depuis un e-mail ne se trompe pas de lettre.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const GROUPS = 3;
const GROUP_SIZE = 4;

/** Ramène une saisie à sa forme de référence : majuscules, sans préfixe ni séparateurs. */
function normalize(input) {
  const raw = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const body = raw.startsWith('MC') && raw.length === 2 + GROUPS * GROUP_SIZE ? raw.slice(2) : raw;
  return body.length === GROUPS * GROUP_SIZE && [...body].every((c) => ALPHABET.includes(c)) ? body : '';
}

const hash = (body) => crypto.createHash('sha256').update(`mc-warranty:${body}`).digest('hex');
const format = (body) => `MC-${body.match(new RegExp(`.{${GROUP_SIZE}}`, 'g')).join('-')}`;

/** Crée un code pour une commande et renvoie sa forme lisible, visible cette seule fois. */
function create(db, { orderRef = '', by = null } = {}) {
  let body = '';
  for (let i = 0; i < GROUPS * GROUP_SIZE; i++) body += ALPHABET[crypto.randomInt(ALPHABET.length)];
  db.run(
    'INSERT INTO warranty_codes (code_hash, hint, order_ref, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
    hash(body),
    body.slice(-4),
    String(orderRef).trim().slice(0, 60),
    by,
    now()
  );
  return format(body);
}

/** Garantie active d'un membre, ou rien. */
const forUser = (db, userId) =>
  db.get('SELECT id, hint, order_ref, used_at FROM warranty_codes WHERE used_by = ? AND revoked_at IS NULL ORDER BY used_at LIMIT 1', userId);

/**
 * Active un code pour un membre. Renvoie { ok } ou { error } :
 * 'format' (saisie illisible), 'unknown' (code inconnu ou révoqué), 'used' (déjà activé par un autre compte).
 */
function redeem(db, user, input) {
  const body = normalize(input);
  if (!body) return { error: 'format' };
  return db.tx(() => {
    const row = db.get('SELECT * FROM warranty_codes WHERE code_hash = ?', hash(body));
    if (!row || row.revoked_at) return { error: 'unknown' };
    if (row.used_by && row.used_by !== user.id) return { error: 'used' };
    if (!row.used_by) {
      const taken = db.run('UPDATE warranty_codes SET used_by = ?, used_at = ? WHERE id = ? AND used_by IS NULL', user.id, now(), row.id);
      if (!taken.changes) return { error: 'used' };
    }
    // Un acheteur vérifié devient Premium ; l'équipe garde son rôle.
    db.run("UPDATE users SET role = 'premium' WHERE id = ? AND role = 'member'", user.id);
    return { ok: true, orderRef: row.order_ref };
  });
}

module.exports = { normalize, format, create, redeem, forUser };
