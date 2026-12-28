'use strict';

const path = require('path');

const root = path.join(__dirname, '..');
const env = process.env;
const production = env.NODE_ENV === 'production';

module.exports = {
  root,
  production,
  port: Number(env.PORT) || 3000,
  // Adresse publique du forum, utilisée pour vérifier l'origine des requêtes.
  // Vide : on se fie à l'en-tête Host.
  publicUrl: (env.PUBLIC_URL || '').replace(/\/$/, ''),
  dataDir: path.resolve(root, env.DATA_DIR || 'data'),
  dbFile: env.DB_FILE || null,
  // Le compte qui s'inscrit avec cette adresse devient administrateur.
  adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
  // Nombre de proxys de confiance devant l'application (1 pour nginx seul,
  // 2 pour Cloudflare + nginx). Jamais « true » : l'en-tête X-Forwarded-For
  // serait alors cru tel quel, et les limites par adresse contournables.
  trustProxy: env.TRUST_PROXY === 'true' ? 1 : Math.max(0, Math.min(5, parseInt(env.TRUST_PROXY, 10) || 0)),
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : production,
  // Connexion par Discord : active dès que les deux valeurs sont renseignées
  // (application créée sur discord.com/developers, redirection vers /auth/discord/callback).
  discordAuth: {
    clientId: (env.DISCORD_CLIENT_ID || '').trim(),
    clientSecret: (env.DISCORD_CLIENT_SECRET || '').trim(),
  },
  sessionDays: 30,
  postsPerPage: 20,
  threadsPerPage: 25,
  maxPostLength: 20000,
  maxUploadBytes: 4 * 1024 * 1024,
  links: {
    site: 'https://microcoaster.com',
    app: 'https://app.microcoaster.dev',
    docs: env.DOCS_URL || 'https://docs.microcoaster.dev',
    discord: env.DISCORD_URL || 'https://discord.gg/microcoaster',
    github: 'https://github.com/Microcoaster',
    instagram: 'https://www.instagram.com/microcoaster/',
    youtube: 'https://www.youtube.com/@microcoaster/videos',
  },
};

// Une adresse publique mal écrite ferait échouer tous les formulaires sans
// rien annoncer : autant refuser de démarrer avec un message clair.
if (module.exports.publicUrl) {
  let ok = false;
  try {
    ok = /^https?:$/.test(new URL(module.exports.publicUrl).protocol);
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new Error(`PUBLIC_URL doit commencer par http:// ou https:// (reçu : ${module.exports.publicUrl})`);
  }
}
