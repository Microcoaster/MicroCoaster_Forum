'use strict';

/**
 * Remplit une base vide avec des membres, des sujets et des demandes fictifs,
 * pour voir le forum vivant en local. Ne tourne jamais en production.
 *   npm run demo
 */
const config = require('../src/config');
const { openDefault, now } = require('../src/db');
const { seed } = require('../src/seed');
const auth = require('../src/auth');
const forum = require('../src/forum');
const markdown = require('../src/markdown');

const PASSWORD = 'demo-microcoaster';
const H = 3600;
const D = 86400;

const USERS = [
  ['Tristan', 'admin', 'Fondateur', 'Vannes'],
  ['Yamakajump', 'admin', 'Développement', ''],
  ['Lena', 'moderator', 'Gardienne des tracés', 'Lyon'],
  ['Hugo', 'support', 'Support technique', ''],
  ['LoopingLouis', 'premium', 'Accro aux inversions', 'Strasbourg'],
  ['Marta_H0', 'premium', '1:87 ou rien', 'Graz'],
  ['BenJ', 'member', '', 'Eindhoven'],
  ['Clothoide', 'member', 'Calcule ses courbes', 'Nantes'],
  ['PetitTrain', 'member', '', ''],
  ['Airtime42', 'member', 'Camelbacks forever', 'Bruxelles'],
  ['Nora', 'member', '', 'Montréal'],
  ['FilamentFou', 'member', 'PLA, PETG, patience', 'Toulouse'],
];

// [forum, auteur, étiquette, titre, message, âge en heures, réponses [auteur, message]]
const THREADS = [
  ['annonces', 'Tristan', 'news', 'Bienvenue sur le forum MicroCoaster', `Le forum est ouvert.\n\nLe Discord reste l'endroit pour discuter en direct. Ici, on garde ce qui mérite de rester : vos **réalisations**, les guides, les réponses aux questions qui reviennent.\n\nTrois choses pour bien démarrer :\n\n- passez dire bonjour dans **Présentations** ;\n- lisez la charte, elle tient en six lignes ;\n- pour une commande ou une garantie, ouvrez une demande dans **Support** : elle reste privée.\n\nBonne visite, et montrez-nous vos circuits !`, 30 * 24, [
    ['LoopingLouis', 'Enfin ! Le Discord va trop vite pour retrouver un réglage trois semaines après. Merci pour le forum 🎢'],
    ['Marta_H0', 'Great news. Will the forum stay bilingual? Half of our club reads English only.'],
    ['Tristan', '@Marta_H0 oui : l’interface existe en français et en anglais, et chacun écrit dans la langue qu’il préfère.'],
  ], { pinned: 1 }],
  ['annonces', 'Yamakajump', 'news', 'Web App : les timelines arrivent', `La prochaine version de la Web App permet d'enchaîner vos modules dans une **timeline** : lift, fumée, son, aiguillage, le tout calé à la demi-seconde.\n\nOn cherche une dizaine de testeurs. Si vous avez au moins deux modules connectés, répondez ici.`, 9 * 24, [
    ['Clothoide', 'Partant. J’ai un Lift Hill et un Switch Track, et un besoin maladif de tout synchroniser.'],
    ['Airtime42', 'Partant aussi, avec la Smoke Machine. Est-ce qu’on pourra déclencher une séquence depuis un capteur de passage ?'],
    ['Yamakajump', '@Airtime42 c’est prévu pour la version suivante. Pour l’instant le départ est manuel ou programmé.'],
  ]],
  ['presentations', 'Nora', null, 'Bonjour depuis Montréal', `Salut tout le monde ! Je découvre le modélisme de coasters après quinze ans de trains miniatures. Mon réseau H0 a un coin vide de 60 × 40 cm, et je compte bien y poser un Zephyr.\n\nDes conseils pour une première installation ?`, 5 * 24, [
    ['Lena', 'Bienvenue Nora ! 60 × 40 c’est déjà confortable. Commence par un tracé simple : lift, première descente, une bosse, retour en gare. Tu ajouteras le reste ensuite.'],
    ['PetitTrain', 'Bienvenue ! Même parcours que toi, les trains d’abord. Attention, c’est contagieux.'],
  ]],
  ['zephyr', 'Marta_H0', 'guide', 'Réglage des roues du Zephyr : ce qui a marché chez moi', `Après trois soirées de tâtonnements, voici la méthode qui me donne un train qui boucle le circuit à tous les coups.\n\n1. Vérifier que les **24 roues** tournent librement, une par une, avant de poser le train.\n2. Poser le train sur un tronçon droit et incliné de quelques degrés : il doit partir seul.\n3. Si un wagon freine, c'est presque toujours le guidage avant, pas les roues porteuses.\n\n> Rayon de courbe minimal : 50 mm. En dessous, le train frotte, quoi qu'on règle.\n\nUne goutte d'huile fine sur les micro-roulements, pas plus. Trop d'huile attire la poussière.`, 6 * 24, [
    ['BenJ', 'Merci, le point 3 m’a sauvé la soirée. C’était bien le guidage avant du deuxième wagon.'],
    ['LoopingLouis', 'Tu utilises quelle huile ? J’ai essayé de l’huile pour machine à coudre, ça tient bien.'],
    ['Marta_H0', '@LoopingLouis de l’huile pour trains miniatures, la plus fluide que j’ai trouvée. La machine à coudre fait très bien l’affaire aussi.'],
    ['Hugo', 'Très bon guide. J’ajoute un détail côté support : si un roulement accroche dès le déballage, ne forcez pas, ouvrez une demande et on vous le remplace.'],
  ], { solved: 2 }],
  ['zephyr', 'PetitTrain', 'question', 'Le train s’arrête au sommet de la deuxième bosse', `Mon Zephyr passe le lift et la première descente sans souci, puis s'arrête pile au sommet de la deuxième bosse. Une fois sur trois il repart en arrière.\n\nLa bosse fait environ 9 cm de haut, la première descente part de 18 cm. Une idée ?`, 26, [
    ['Clothoide', 'À vue de nez ta bosse est trop haute pour l’énergie qui reste. Règle empirique : chaque élément doit culminer à 70 % au plus de la hauteur du précédent. 18 cm → 12 cm passerait en théorie, mais les frottements en courbe mangent le reste.'],
    ['PetitTrain', 'J’ai une courbe serrée juste avant la bosse, effectivement. Je vais l’élargir et je vous dis.'],
    ['Airtime42', 'Vérifie aussi que la voie est bien de niveau en travers dans la courbe. Un dévers mal réglé coûte énormément de vitesse.'],
  ]],
  ['circuits', 'Clothoide', 'guide', 'Pourquoi vos loopings ne sont pas ronds (et c’est tant mieux)', `Un looping circulaire écrase les passagers à l'entrée et les décolle au sommet. Les vrais ont une forme en goutte : la **clothoïde**, dont le rayon se resserre vers le haut.\n\nÀ notre échelle la raison change, mais la forme reste la bonne : un rayon serré au sommet garde le train plaqué à la voie même quand il a perdu de la vitesse.\n\nConcrètement, pour un looping de 12 cm de haut :\n\n- rayon de 9 cm à l'entrée et à la sortie ;\n- rayon de 4 cm au sommet ;\n- entrée et sortie décalées de l'épaisseur d'une voie, sinon le train se percute lui-même.\n\nJe peux partager mon gabarit à imprimer si ça intéresse du monde.`, 4 * 24, [
    ['LoopingLouis', 'Ça intéresse du monde. Moi, par exemple. Beaucoup.'],
    ['FilamentFou', 'Oui pour le gabarit ! En PETG il tiendra mieux la forme que le PLA si le circuit reste près d’une fenêtre.'],
    ['Lena', 'Sujet épinglé en esprit. Si tu ajoutes le fichier je le passe en guide de référence.'],
  ]],
  ['impression-3d', 'FilamentFou', 'showcase', 'Supports de voie imprimés en vase mode', `Essai du week-end : des piliers imprimés en mode vase, donc une seule paroi, donc dix minutes pièce au lieu de quarante.\n\nIls sont étonnamment rigides une fois collés sur le socle. Buse de 0,4 mm, PETG, 0,2 mm de couche.\n\nSeul défaut : il faut un socle bien plan, sinon le pilier vrille.`, 50, [
    ['BenJ', 'Nice. Did you try the 0.2 mm nozzle profile? The fine version looks much closer to real lattice supports.'],
    ['FilamentFou', '@BenJ pas encore, ma buse de 0,2 est bouchée depuis l’été. C’est sur la liste.'],
  ]],
  ['propulsion', 'Airtime42', 'question', 'Lift Hill : la chaîne saute sous charge', `Avec trois wagons tout va bien. Avec les cinq, la chaîne saute une dent à mi-pente et le train redescend d'un cran.\n\nMoteur d'origine, alimentation d'origine. La tension de chaîne me paraît correcte.`, 18, [
    ['Hugo', 'Deux pistes. D’abord la tension : la chaîne doit pouvoir s’écarter de 2 à 3 mm au milieu de la pente, pas plus. Ensuite l’alignement du pignon haut : s’il est légèrement de travers, ça ne se voit qu’en charge.'],
    ['Airtime42', 'C’était le pignon haut, décalé d’un petit millimètre. Recalé, les cinq wagons montent. Merci !'],
  ], { solved: 1 }],
  ['switch-track', 'BenJ', 'bug', 'Switch Track stays between two positions after power loss', `If power drops while the switch is moving, it stays halfway and reports "position 1" on reconnect. The next train derails.\n\nFirmware from last month, module claimed in the Web App.`, 40, [
    ['Yamakajump', 'Reproduced, thanks for the clear report. The module trusts its last saved position instead of homing at boot. Fix planned: a homing move at every power-up.'],
    ['BenJ', 'Perfect. Until then I added a small UPS on that module.'],
  ]],
  ['effets', 'LoopingLouis', 'showcase', 'Tunnel avec fumée et flash synchronisés', `Le train entre dans le tunnel, la Smoke Machine lâche une bouffée, deux LED blanches flashent à la sortie. Effet garanti sur les invités.\n\nLe tout tient dans une timeline de quatre secondes. Le plus long a été de cacher les câbles.`, 60, [
    ['Nora', 'Je veux la même chose. Combien de temps la fumée met-elle à se dissiper entre deux passages ?'],
    ['LoopingLouis', 'Une vingtaine de secondes dans un tunnel de 15 cm. J’ai percé deux évents à l’arrière pour accélérer.'],
    ['Airtime42', '🔥 Vidéo, vidéo !'],
  ]],
  ['web-app', 'Clothoide', 'idea', 'Timelines : pouvoir dupliquer une séquence', `Petit manque du quotidien : je construis mes séquences par variations d'une même base, et je recrée tout à la main à chaque fois.\n\nUn bouton « dupliquer » sur une timeline ferait gagner un temps fou.`, 30, [
    ['Yamakajump', 'Noté, et c’est facile à faire. Ça partira avec la prochaine mise à jour.'],
  ]],
  ['firmware', 'PetitTrain', 'question', 'ESP32 : le Wi-Fi décroche derrière le décor', `Mon module est caché derrière une montagne en plâtre et grillage. Il se déconnecte toutes les dix minutes.\n\nLe grillage fait-il cage de Faraday ?`, 12, [
    ['Hugo', 'Oui, très probablement. Un grillage métallique à mailles fines bloque bien le 2,4 GHz. Sortez l’antenne du décor, ou déportez le module de quelques centimètres hors du grillage.'],
  ]],
  ['realisations', 'Marta_H0', 'showcase', 'Mon premier circuit complet : « Föhn »', `Six mois de travail, 2,40 m de voie, un lift, une descente de 22 cm, deux bosses et une hélice finale.\n\nLe décor s'inspire des Alpes autrichiennes : rochers en plâtre, sapins en fil de fer, et un petit chalet pour la gare.\n\nProchaine étape : l'éclairage de nuit.`, 3 * 24, [
    ['Lena', 'Magnifique. L’hélice finale autour du rocher, c’est exactement le genre de détail qui fait un circuit.'],
    ['Nora', 'C’est ce que je veux faire quand je serai grande.'],
    ['Tristan', 'Superbe travail Marta. On aimerait le montrer dans la prochaine lettre d’information, si tu es d’accord.'],
    ['Marta_H0', 'Avec plaisir !'],
  ]],
  ['realisations', 'Airtime42', 'wip', 'En chantier : un woodie au 1:87', `Structure en baguettes de 2 × 2 mm, collées une à une. J'en suis à 400 et il en reste à peu près le double.\n\nJe posterai l'avancement ici.`, 8, []],
  ['entraide', 'Nora', 'question', 'Quelle colle pour fixer la voie sur du polystyrène ?', `La colle plastique fait fondre mon socle en polystyrène extrudé. Que faut-il utiliser ?`, 4, [
    ['FilamentFou', 'De la colle vinylique (colle à bois blanche) ou une colle sans solvant. Jamais de cyano ni de colle plastique sur du polystyrène.'],
  ]],
  ['parcs', 'LoopingLouis', null, 'Votre coaster préféré, et pourquoi', `Je commence : un méga coaster, pour ses bosses à airtime qui n'en finissent pas. C'est d'ailleurs lui qui m'a donné envie d'en reproduire un.\n\nEt vous ?`, 7 * 24, [
    ['Airtime42', 'Tout ce qui a des camelbacks. Mon pseudo n’est pas un hasard.'],
    ['Clothoide', 'Les vieux loopings Schwarzkopf. Des courbes dessinées à la main, et ça roule encore cinquante ans après.'],
    ['PetitTrain', 'Un petit coaster familial en bois, celui de mon enfance. Pas le plus haut, mais le premier.'],
  ]],
  ['hors-sujet', 'BenJ', null, 'What are you printing this week?', `Besides coaster parts, I mean. I am on my fourth cable organiser and I regret nothing.`, 20, [
    ['FilamentFou', 'Un support pour bobines. Pour imprimer plus de bobines. Le cercle est complet.'],
  ]],
  ['suggestions', 'Lena', 'idea', 'Un concours de circuits chaque saison ?', `Proposition : un thème par saison, un mois pour construire, vote de la communauté.\n\nPremier thème possible : « le plus petit circuit qui boucle ».`, 2 * 24, [
    ['Nora', 'Oui ! Avec une catégorie débutants, s’il vous plaît.'],
    ['Tristan', 'On en parle en interne cette semaine. L’idée nous plaît beaucoup.'],
  ]],
];

const TICKETS = [
  ['PetitTrain', 'technical', 'Lift Hill livré avec un pignon fendu', `Bonjour, en déballant mon Lift Hill j'ai trouvé le pignon haut fendu sur un côté. Commande reçue la semaine dernière. Est-il possible d'en recevoir un autre ?`, 'answered', 'high', 'Hugo', [
    ['Hugo', 'message', 'Bonjour, désolé pour ce défaut. Pouvez-vous joindre une photo du pignon ? Nous vous en envoyons un neuf dès réception.'],
    ['Hugo', 'note', 'Troisième pignon fendu ce mois-ci sur le même lot. À remonter à la production.'],
  ]],
  ['Nora', 'product', 'Livraison au Canada : délais ?', `Bonjour, livrez-vous au Québec, et sous quel délai en général ?`, 'open', 'medium', null, []],
  ['BenJ', 'warranty', 'Premium code not accepted', `My premium code is rejected in the Web App with "already used". I bought the set new last month.`, 'pending', 'medium', 'Hugo', [
    ['Hugo', 'message', 'Thanks, I am checking the code on our side and come back to you today.'],
  ]],
  ['Airtime42', 'other', 'Changement de pseudo', `Bonjour, serait-il possible de changer mon pseudo en « Airtime » tout court ?`, 'resolved', 'low', 'Lena', [
    ['Lena', 'message', 'Bonjour, le pseudo « Airtime » est déjà pris, je vous propose de garder l’actuel. Dites-moi si une autre variante vous convient.'],
  ]],
];

async function main() {
  if (config.production) throw new Error('Les données de démonstration ne se chargent pas en production.');
  const db = openDefault();
  seed(db);
  if (db.get('SELECT COUNT(*) AS n FROM users').n > 0) {
    console.log('La base contient déjà des comptes : rien n’a été ajouté.');
    return db.close();
  }

  const hash = await auth.hashPassword(PASSWORD);
  const t0 = now();
  const users = {};
  USERS.forEach(([username, role, title, location], i) => {
    const created = t0 - (40 - i * 2) * D;
    const id = db.insert(
      `INSERT INTO users (username, email, password_hash, role, title, location, lang, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, 'fr', ?, ?)`,
      username,
      `${username.toLowerCase()}@demo.invalid`,
      hash,
      role,
      title,
      location,
      created,
      i < 5 ? t0 - i * 90 : t0 - (i - 3) * 5 * H
    );
    users[username] = db.get('SELECT * FROM users WHERE id = ?', id);
  });

  for (const [slug, author, label, title, body, ageHours, replies, flags = {}] of THREADS) {
    const board = db.get('SELECT * FROM forums WHERE slug = ?', slug);
    const start = t0 - ageHours * H;
    const thread = forum.createThread(db, { forum: board, user: users[author], title, body, label, at: start });
    const step = Math.max(600, Math.floor((ageHours * H * 0.8) / (replies.length + 1)));
    const ids = [];
    replies.forEach(([who, text], i) => {
      const fresh = db.get('SELECT * FROM threads WHERE id = ?', thread.id);
      ids.push(forum.createPost(db, { thread: fresh, user: users[who], body: text, at: start + step * (i + 1) }).id);
    });
    if (flags.pinned) db.run('UPDATE threads SET pinned = 1 WHERE id = ?', thread.id);
    if (flags.solved !== undefined) {
      db.run('UPDATE threads SET solved_post_id = ? WHERE id = ?', ids[flags.solved], thread.id);
    }
    db.run('UPDATE threads SET view_count = ? WHERE id = ?', 40 + ((thread.id * 137) % 900), thread.id);
  }

  // Quelques réactions, pour que les compteurs ne soient pas tous à zéro.
  const posts = db.all('SELECT * FROM posts ORDER BY id');
  const names = Object.keys(users);
  posts.forEach((post, i) => {
    for (let k = 0; k < (i * 7) % 4; k++) {
      const reader = users[names[(i + k * 3 + 1) % names.length]];
      if (reader.id === post.user_id) continue;
      const emoji = forum.REACTIONS[(i + k) % forum.REACTIONS.length];
      const exists = db.get(
        'SELECT 1 AS x FROM reactions WHERE post_id = ? AND user_id = ? AND emoji = ?',
        post.id,
        reader.id,
        emoji
      );
      if (!exists) forum.toggleReaction(db, post, reader, emoji);
    }
  });

  TICKETS.forEach(([author, category, subject, body, status, priority, assignee, messages], i) => {
    const created = t0 - (i + 1) * 9 * H;
    const id = db.insert(
      `INSERT INTO tickets (user_id, category, subject, status, priority, assigned_to, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      users[author].id,
      category,
      subject,
      status,
      priority,
      assignee ? users[assignee].id : null,
      created,
      created + messages.length * H
    );
    const add = (who, kind, text, at) =>
      db.run(
        'INSERT INTO ticket_messages (ticket_id, user_id, body, body_html, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        users[who].id,
        text,
        markdown.render(text).html,
        kind,
        at
      );
    add(author, 'message', body, created);
    messages.forEach(([who, kind, text], k) => add(who, kind, text, created + (k + 1) * H));
  });

  // Les notifications nées du remplissage n'ont pas d'intérêt : on repart à zéro.
  db.run('DELETE FROM notifications');
  db.run('UPDATE users SET read_all_at = 0');
  db.run('DELETE FROM thread_reads');
  db.close();

  console.log(`Données de démonstration chargées : ${USERS.length} membres, ${THREADS.length} sujets.`);
  console.log(`Tous les comptes ont le mot de passe « ${PASSWORD} ».`);
  console.log('Administrateur : Tristan · modération : Lena · support : Hugo · membre : Nora');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
