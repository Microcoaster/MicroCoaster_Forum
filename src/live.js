'use strict';

/**
 * Temps réel par Server-Sent Events : un flux HTTP ouvert par page, sans
 * bibliothèque côté client. Chaque connexion s'abonne à des canaux
 * (« user:12 », « thread:40 », « ticket:7 ») et reçoit ce qui y est publié.
 */
const channels = new Map();
const MAX_PER_CLIENT = 6;
const perClient = new Map();

function subscribe(req, res, names) {
  const key = req.user ? `u${req.user.id}` : req.ip;
  const open = perClient.get(key) || 0;
  if (open >= MAX_PER_CLIENT) return res.status(429).end();
  perClient.set(key, open + 1);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 5000\n\n');

  for (const name of names) {
    if (!channels.has(name)) channels.set(name, new Set());
    channels.get(name).add(res);
  }
  const beat = setInterval(() => res.write(': ping\n\n'), 25000);

  req.on('close', () => {
    clearInterval(beat);
    const left = (perClient.get(key) || 1) - 1;
    if (left > 0) perClient.set(key, left);
    else perClient.delete(key);
    for (const name of names) {
      const set = channels.get(name);
      if (!set) continue;
      set.delete(res);
      if (set.size === 0) channels.delete(name);
    }
  });
}

function publish(name, event, data) {
  const set = channels.get(name);
  if (!set) return;
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) res.write(frame);
}

/** Ferme tous les flux, pour un arrêt propre du serveur. */
function closeAll() {
  for (const set of channels.values()) for (const res of set) res.end();
  channels.clear();
}

module.exports = { subscribe, publish, closeAll };
