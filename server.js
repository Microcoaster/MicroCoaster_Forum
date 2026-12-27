'use strict';

const config = require('./src/config');
const { openDefault, now } = require('./src/db');
const { createApp } = require('./src/app');
const live = require('./src/live');

const db = openDefault();
const app = createApp(db);

// Ménage quotidien : sessions expirées et vieilles notifications déjà lues.
const sweep = () => {
  db.run('DELETE FROM sessions WHERE expires_at < ?', now());
  db.run('DELETE FROM notifications WHERE read_at IS NOT NULL AND read_at < ?', now() - 90 * 86400);
};
sweep();
setInterval(sweep, 86400 * 1000).unref();

const server = app.listen(config.port, () => {
  console.log(`MicroCoaster Forum : http://localhost:${config.port}`);
  if (!config.adminEmail) {
    console.log('ADMIN_EMAIL n’est pas défini : aucun compte ne deviendra administrateur à l’inscription.');
  }
});

function shutdown() {
  live.closeAll();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
