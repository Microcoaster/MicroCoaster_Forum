'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mcf-test-'));
process.env.ADMIN_EMAIL = 'boss@example.test';

const { open } = require('../src/db');
const { createApp } = require('../src/app');
const markdown = require('../src/markdown');
const live = require('../src/live');

let server;
let base;
let db;
let discordMe = null;

before(async () => {
  db = open(':memory:');
  // Discord simulé : `discordMe` est le compte que Discord annonce.
  const fetchImpl = async (url) => ({
    ok: true,
    json: async () => (String(url).endsWith('/oauth2/token') ? { access_token: 'jeton' } : discordMe),
  });
  server = createApp(db, { discord: { fetchImpl, settings: { clientId: 'id', clientSecret: 'secret' } } }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  live.closeAll();
  server.close();
  db.close();
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

/** Petit navigateur : garde les cookies et joint le jeton de session aux envois. */
function client() {
  const jar = new Map();
  let csrf = '';
  async function request(url, options = {}) {
    const res = await fetch(base + url, {
      redirect: 'manual',
      ...options,
      headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...options.headers },
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const i = pair.indexOf('=');
      if (pair.slice(i + 1)) jar.set(pair.slice(0, i), pair.slice(i + 1));
      else jar.delete(pair.slice(0, i));
    }
    const text = await res.text();
    const found = /<meta name="csrf" content="([^"]*)"/.exec(text);
    if (found) csrf = found[1];
    return { status: res.status, text, location: res.headers.get('location') };
  }
  return {
    get: (url) => request(url),
    post: (url, fields = {}, { token = true } = {}) =>
      request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ ...(token ? { _csrf: csrf } : {}), ...fields }).toString(),
      }),
    raw: (url, body, type) =>
      request(url, { method: 'POST', headers: { 'content-type': type, 'x-csrf-token': csrf }, body }),
    async register(username, email = `${username}@example.test`) {
      const res = await this.post('/register', { username, email, password: 'correct-horse', rules: '1' });
      assert.equal(res.status, 302, `inscription de ${username}`);
      await this.get('/');
      return this;
    },
  };
}

test('l’accueil liste les forums de départ', async () => {
  const res = await client().get('/');
  assert.equal(res.status, 200);
  assert.match(res.text, /Zephyr/);
});

test('inscription, sujet, réponse et recherche', async () => {
  const alice = await client().register('alice');
  const created = await alice.post('/f/zephyr/new', {
    title: 'Mon looping <script>alert(1)</script>',
    body: 'Le **clothoïde** tient bien. <img src=x onerror=alert(1)>',
    label: 'showcase',
  });
  assert.equal(created.status, 302);
  const page = await alice.get(created.location);
  assert.equal(page.status, 200);
  assert.match(page.text, /<strong>clothoïde<\/strong>/);
  assert.doesNotMatch(page.text, /<script>alert/, 'le titre est échappé');
  assert.doesNotMatch(page.text, /<img src=x/, 'le HTML brut du message est échappé');

  const bob = await client().register('bob');
  const id = /\/t\/(\d+)/.exec(created.location)[1];
  const reply = await bob.post(`/t/${id}/reply`, { body: 'Bravo @alice, superbe.' });
  assert.equal(reply.status, 302);

  const notifications = await alice.get('/notifications');
  assert.match(notifications.text, /bob/, 'alice est prévenue de la réponse');

  const search = await bob.get('/search?q=clothoide');
  assert.match(search.text, /Mon looping/, 'la recherche ignore les accents');
});

test('une écriture sans jeton de session est refusée', async () => {
  const carol = await client().register('carol');
  const res = await carol.post('/f/zephyr/new', { title: 'Sans jeton', body: 'Refusé.' }, { token: false });
  assert.equal(res.status, 403);
});

test('une requête venue d’un autre site est refusée', async () => {
  const res = await fetch(`${base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' },
    body: 'login=a&password=b',
  });
  assert.equal(res.status, 403);
});

test('un membre ne publie pas dans les annonces et n’entre pas en modération', async () => {
  const dave = await client().register('dave');
  assert.equal((await dave.post('/f/annonces/new', { title: 'Fausse annonce', body: 'Coucou.' })).status, 403);
  assert.equal((await dave.get('/admin')).status, 403);
  assert.equal((await client().get('/admin')).status, 302, 'un visiteur est renvoyé à la connexion');
});

test('ticket : privé, et les notes internes restent à l’équipe', async () => {
  const boss = await client().register('boss', 'boss@example.test');
  const erin = await client().register('erin');
  const frank = await client().register('frank');

  const opened = await erin.post('/tickets/new', {
    category: 'technical',
    subject: 'Le lift ne démarre plus',
    body: 'Il reste muet depuis hier soir, alimentation vérifiée.',
  });
  assert.equal(opened.status, 302);
  assert.equal((await frank.get(opened.location)).status, 404, 'un autre membre ne voit pas le ticket');

  await boss.get(opened.location);
  await boss.post(`${opened.location}/reply`, { body: 'Note secrète pour le support.', note: '1' });
  await boss.post(`${opened.location}/reply`, { body: 'Bonjour, pouvez-vous envoyer une photo ?' });

  const seen = await erin.get(opened.location);
  assert.match(seen.text, /envoyer une photo/);
  assert.doesNotMatch(seen.text, /Note secrète/);
  assert.match((await boss.get(opened.location)).text, /Note secrète/);
  assert.equal(db.get('SELECT status FROM tickets').status, 'answered');
});

test('seules de vraies images sont acceptées à l’envoi', async () => {
  const gina = await client().register('gina');
  const svg = await gina.raw('/api/upload', '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>', 'image/svg+xml');
  assert.equal(svg.status, 415);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  const ok = await gina.raw('/api/upload', png, 'image/png');
  assert.equal(ok.status, 200);
  assert.match(JSON.parse(ok.text).url, /^\/uploads\/[\w-]+\.png$/);
});

test('un compte banni perd sa session', async () => {
  const boss = client();
  await boss.post('/login', { login: 'boss', password: 'correct-horse' }, { token: false });
  await boss.get('/');
  const harry = await client().register('harry');
  const target = db.get(`SELECT id FROM users WHERE username = 'harry'`);
  const done = await boss.post(`/admin/users/${target.id}/sanction`, { kind: 'ban', duration: '1d', reason: 'Spam' });
  assert.equal(done.status, 302);
  assert.equal((await harry.get('/settings')).status, 302, 'renvoyé à la connexion');
});

test('markdown : liens dangereux et images distantes neutralisés', () => {
  const { html, mentions } = markdown.render(
    '[clic](javascript:alert(1)) ![suivi](https://tracker.example/p.png) ![ok](/uploads/abc123.png) @Alice'
  );
  assert.doesNotMatch(html, /href="javascript:/);
  assert.doesNotMatch(html, /<img[^>]+tracker\.example/);
  assert.match(html, /<img src="\/uploads\/abc123\.png"/);
  assert.deepEqual(mentions, ['alice']);
});

test('un code de garantie ne s’active qu’une fois et rend le membre Premium', () => {
  const warranty = require('../src/warranty');
  const { now } = require('../src/db');
  const mk = (name) =>
    db.insert(
      'INSERT INTO users (username, email, password_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)',
      name, `${name}@example.test`, 'x', now(), now()
    );
  const first = { id: mk('acheteur1') };
  const second = { id: mk('acheteur2') };
  const code = warranty.create(db, { orderRef: '#1042' });
  assert.match(code, /^MC-[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
  // La base ne garde pas le code en clair.
  assert.equal(db.all('SELECT * FROM warranty_codes').some((row) => Object.values(row).includes(code)), false);

  assert.equal(warranty.redeem(db, first, 'pas un code').error, 'format');
  assert.equal(warranty.redeem(db, first, 'MC-2222-2222-2222').error, 'unknown');
  // Minuscules, espaces et tirets manquants sont acceptés.
  assert.equal(warranty.redeem(db, first, ` ${code.toLowerCase().replace(/-/g, ' ')} `).ok, true);
  assert.equal(db.get('SELECT role FROM users WHERE id = ?', first.id).role, 'premium');
  assert.equal(warranty.forUser(db, first.id).order_ref, '#1042');
  assert.equal(warranty.redeem(db, second, code).error, 'used');
  assert.equal(db.get('SELECT role FROM users WHERE id = ?', second.id).role, 'member');
  // Révoqué : il ne compte plus.
  db.run('UPDATE warranty_codes SET revoked_at = ? WHERE used_by = ?', now(), first.id);
  assert.equal(warranty.forUser(db, first.id), undefined);
});

test('Discord : un compte importé revient à son auteur, et à lui seul', async () => {
  const { now } = require('../src/db');
  const id = db.insert(
    `INSERT INTO users (username, email, password_hash, role, badges, discord_id, created_at, last_seen_at)
     VALUES ('vieux_rider', 'vieux_rider@discord.invalid', 'unclaimed', 'premium', 'discord', '111222333444', ?, 0)`,
    now()
  );
  // S'inscrire sous ce pseudo ne suffit pas.
  const intruder = client();
  await intruder.get('/register');
  const refused = await intruder.post('/register', { username: 'vieux_rider', email: 'x@example.test', password: 'correct-horse', rules: '1' });
  assert.equal(refused.status, 400);
  assert.equal(db.get('SELECT password_hash FROM users WHERE id = ?', id).password_hash, 'unclaimed');

  // Un retour de Discord sans l'état attendu est refusé.
  const forged = client();
  discordMe = { id: '111222333444', username: 'vieux', email: 'vrai@example.test', verified: true };
  const bad = await forged.get('/auth/discord/callback?code=abc&state=invente');
  assert.equal(bad.location, '/login');
  assert.equal(db.get('SELECT password_hash FROM users WHERE id = ?', id).password_hash, 'unclaimed');

  // Le bon compte Discord récupère le compte, son rôle et une vraie adresse.
  const owner = client();
  const start = await owner.get('/auth/discord');
  const state = new URL(start.location).searchParams.get('state');
  const back = await owner.get(`/auth/discord/callback?code=abc&state=${state}`);
  assert.equal(back.location, '/');
  const row = db.get('SELECT * FROM users WHERE id = ?', id);
  assert.equal(row.password_hash, 'discord');
  assert.equal(row.email, 'vrai@example.test');
  assert.equal(row.role, 'premium');
  assert.match((await owner.get('/')).text, /vieux_rider/);

  // Un compte Discord inconnu crée un nouveau compte, pas de collision de pseudo.
  discordMe = { id: '999888777666', username: 'vieux_rider', email: 'autre@example.test', verified: true };
  const other = client();
  const s2 = new URL((await other.get('/auth/discord')).location).searchParams.get('state');
  await other.get(`/auth/discord/callback?code=abc&state=${s2}`);
  assert.equal(db.get("SELECT username FROM users WHERE discord_id = '999888777666'").username, 'vieux_rider_2');
});

test('fusion : un compte importé se rattache à un compte inscrit', async () => {
  const { now } = require('../src/db');
  const boss = await client().register('patron');
  const late = await client().register('nouveau_pseudo');
  const id = db.insert(
    `INSERT INTO users (username, email, password_hash, role, badges, discord_id, post_count, created_at, last_seen_at)
     VALUES ('ancien_pseudo', 'ancien_pseudo@discord.invalid', 'unclaimed', 'premium', 'discord,enthusiast', '555', 3, ?, 0)`,
    now() - 1000
  );
  assert.equal((await late.post(`/admin/users/${id}/merge`, { into: 'nouveau_pseudo' })).status, 403);
  db.run("UPDATE users SET role = 'admin' WHERE username = 'patron'");
  await boss.get('/');
  const done = await boss.post(`/admin/users/${id}/merge`, { into: 'nouveau_pseudo' });
  assert.equal(done.location, '/u/nouveau_pseudo');
  assert.equal(db.get('SELECT 1 AS x FROM users WHERE id = ?', id), undefined);
  const merged = db.get("SELECT * FROM users WHERE username = 'nouveau_pseudo'");
  assert.equal(merged.role, 'premium');
  assert.equal(merged.discord_id, '555');
  assert.equal(merged.post_count, 3);
  assert.match(merged.badges, /enthusiast/);
});

/** Connexion de l'administrateur de test (le compte « boss »), créé au besoin. */
async function bossClient() {
  const boss = client();
  const res = await boss.post('/login', { login: 'boss', password: 'correct-horse' }, { token: false });
  if (res.status !== 302) {
    await boss.register('boss', 'boss@example.test');
  } else {
    await boss.get('/');
  }
  return boss;
}

test('correctifs : réponse refusée gardée, mention inconnue, solution perso, signalement perso', async () => {
  const boss = await bossClient();
  const ana = await client().register('ana_t');
  const ben = await client().register('ben_t');
  const created = await ana.post('/f/zephyr/new', { title: 'Sujet de correctifs', body: 'Premier message, @ben_t et @fantome_x.' });
  const id = /\/t\/(\d+)/.exec(created.location)[1];
  const page = await ana.get(created.location);
  assert.match(page.text, /href="\/u\/ben_t"/);
  assert.doesNotMatch(page.text, /href="\/u\/fantome_x"/, 'une mention inconnue n’est pas un lien');

  // Une réponse trop longue est refusée, le texte reste dans la boîte.
  const long = 'x'.repeat(20001);
  const refused = await ben.post(`/t/${id}/reply`, { body: long });
  assert.equal(refused.status, 400);
  assert.match(refused.text, /x{200}/);
  assert.match(refused.text, /20/);
  const empty = await ben.post(`/t/${id}/reply`, { body: ' ' });
  assert.equal(empty.status, 400);

  // Signaler son propre message est refusé.
  const first = db.get('SELECT id FROM posts WHERE thread_id = ? ORDER BY id LIMIT 1', Number(id));
  assert.equal((await ana.post(`/p/${first.id}/report`, { reason: 'moi-même' })).status, 400);

  // Se désigner soi-même comme solution ne compte pas.
  const own = await ana.post(`/t/${id}/reply`, { body: 'Ma propre réponse.' });
  const ownId = Number(/#p(\d+)/.exec(own.location)[1]);
  await ana.post(`/t/${id}/solve`, { post_id: ownId });
  assert.equal(db.get('SELECT solved_post_id AS s FROM threads WHERE id = ?', Number(id)).s, ownId);
  assert.doesNotMatch((await ben.get('/u/ana_t')).text, /<dt>Solutions<\/dt><dd>1<\/dd>/);
  // Celle d'un autre compte compte, et prévient son auteur ; la retirer retire l'alerte.
  const help = await ben.post(`/t/${id}/reply`, { body: 'Voici la solution.' });
  const helpId = Number(/#p(\d+)/.exec(help.location)[1]);
  await ana.post(`/t/${id}/solve`, { post_id: helpId });
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM notifications WHERE type = 'solved' AND post_id = ?`, helpId).n, 1);
  await ana.post(`/t/${id}/solve`, { post_id: helpId });
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM notifications WHERE type = 'solved' AND post_id = ?`, helpId).n, 0);

  // Supprimer une réponse efface ses notifications ; l'édition par l'équipe laisse une trace.
  await boss.post(`/p/${helpId}/edit`, { body: 'Texte corrigé par l’équipe.' });
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM mod_log WHERE action = 'edit_post'`).n, 1);
  await boss.post(`/t/${id}/pin`);
  assert.match(db.get(`SELECT detail FROM mod_log WHERE action = 'pin' ORDER BY id DESC`).detail, /pinned/);
  await ben.post(`/p/${helpId}/delete`);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM notifications WHERE post_id = ?', helpId).n, 0);
});

test('correctifs : insignes, révocation du Premium, recherche et tickets', async () => {
  const boss = await bossClient();
  const cleo = await client().register('cleo_t');
  const cleoId = db.get(`SELECT id FROM users WHERE username = 'cleo_t'`).id;

  // Insignes : réservés à l'administration, limités à la liste, « discord » conservé.
  db.run(`UPDATE users SET badges = 'discord' WHERE id = ?`, cleoId);
  assert.equal((await cleo.post(`/admin/users/${cleoId}/badges`, { badges: 'founder' })).status, 403);
  const set = await boss.raw(`/admin/users/${cleoId}/badges`, 'badges=patreon&badges=enthusiast&badges=inconnu', 'application/x-www-form-urlencoded');
  assert.equal(set.status, 302);
  assert.equal(db.get('SELECT badges FROM users WHERE id = ?', cleoId).badges, 'discord,patreon,enthusiast');
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM mod_log WHERE action = 'badges'`).n, 1);

  // Révoquer le code remet le membre Premium en simple membre.
  const warranty = require('../src/warranty');
  const code = warranty.create(db, { orderRef: '#77' });
  warranty.redeem(db, { id: cleoId }, code);
  assert.equal(db.get('SELECT role FROM users WHERE id = ?', cleoId).role, 'premium');
  const codeId = db.get('SELECT id FROM warranty_codes WHERE used_by = ?', cleoId).id;
  await boss.post(`/admin/codes/${codeId}/revoke`);
  assert.equal(db.get('SELECT role FROM users WHERE id = ?', cleoId).role, 'member');

  // Recherche : un caractère, et une page trop loin.
  assert.match((await cleo.get('/search?q=a')).text, /2 caract|2 char/);
  assert.doesNotMatch((await cleo.get('/search?q=zephyr&page=9')).text, /href="[^"]*page=8"/);

  // Ticket : trop long refusé avec le texte gardé ; assigné à un non-membre de l'équipe : 400.
  const tooLong = await cleo.post('/tickets/new', { category: 'other', subject: 'Un sujet correct', body: 'y'.repeat(20001) });
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.text, /y{200}/);
  const opened = await cleo.post('/tickets/new', { category: 'other', subject: 'Un sujet correct', body: 'Une description assez longue.' });
  const short = await cleo.post(`${opened.location}/reply`, { body: 'x' });
  assert.equal(short.status, 400);
  const bad = await boss.post(`${opened.location}/update`, { assigned_to: String(cleoId) });
  assert.equal(bad.status, 400);
});
