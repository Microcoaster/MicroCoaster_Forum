'use strict';

/**
 * Structure de départ : créée une seule fois, quand la base est vide.
 * Tout se modifie ensuite depuis l'administration.
 */
const STRUCTURE = [
  {
    fr: 'MicroCoaster',
    en: 'MicroCoaster',
    forums: [
      ['annonces', 'megaphone', 'Annonces', 'Announcements', 'Nouveautés, sorties et informations officielles de l’équipe.', 'News, releases and official word from the team.', 1],
      ['presentations', 'wave', 'Présentations', 'Introductions', 'Vous arrivez ? Dites bonjour et montrez votre installation.', 'New here? Say hello and show us your setup.', 0],
      ['suggestions', 'bulb', 'Idées et retours', 'Ideas & feedback', 'Ce que vous aimeriez voir arriver, sur les produits comme sur le forum.', 'What you would like to see next, for the products and for this forum.', 0],
    ],
  },
  {
    fr: 'Trains et circuits',
    en: 'Trains & tracks',
    forums: [
      ['founders', 'star', 'Founders Edition', 'Founders Edition', 'Les originaux : le tout premier kit et ses pièces.', 'The originals: the very first kit and its parts.', 0],
      ['zephyr', 'train', 'Zephyr', 'Zephyr', 'Le prochain train, à l’échelle H0 : annonces, questions, attentes.', 'The next train, in H0 scale: news, questions, expectations.', 0],
      ['legacy', 'archive', 'Legacy Series', 'Legacy Series', 'La génération au 1:78 : kits, extensions, pièces détachées et entretien.', 'The 1:78 generation: kits, expansions, spare parts and upkeep.', 0],
      ['circuits', 'track', 'Circuits et tracés', 'Layouts & track design', 'Lift, drop, courbes : concevoir un tracé qui roule.', 'Lifts, drops, curves: designing a layout that runs.', 0],
      ['impression-3d', 'cube', 'Impression 3D', '3D printing', 'Tout ce qui s’imprime autour des coasters : pièces, supports, décors, fichiers, réglages et matériaux.', 'Everything you print for your coasters: parts, supports, scenery, files, settings and materials.', 0],
    ],
  },
  {
    fr: 'Modules et électronique',
    en: 'Modules & electronics',
    forums: [
      ['propulsion', 'bolt', 'Lift Hill et Launch Track', 'Lift Hill & Launch Track', 'Faire monter et lancer le train.', 'Getting the train up the hill and out of the station.', 0],
      ['switch-track', 'switch', 'Switch Track', 'Switch Track', 'Aiguillages, positions et synchronisation.', 'Track switches, positions and timing.', 0],
      ['effets', 'spark', 'Effets : fumée, son, lumière', 'Effects: smoke, audio, light', 'Smoke Machine, Module Audio et rubans de LED.', 'Smoke Machine, Audio Module and LED strips.', 0],
      ['web-app', 'app', 'Web App et timelines', 'Web App & timelines', 'Piloter ses modules et écrire ses séquences.', 'Controlling your modules and writing sequences.', 0],
      ['firmware', 'chip', 'ESP32 et bricolage', 'ESP32 & tinkering', 'Firmware, Wi-Fi, câblage et montages maison.', 'Firmware, Wi-Fi, wiring and home-made builds.', 0],
    ],
  },
  {
    fr: 'Communauté',
    en: 'Community',
    forums: [
      ['realisations', 'camera', 'Vos réalisations', 'Showcase', 'Photos et vidéos de vos coasters, finis ou en chantier.', 'Photos and videos of your coasters, finished or in progress.', 0],
      ['creations', 'hammer', 'Projets de la communauté', 'Community builds', 'Les coasters conçus et construits par les passionnés, hors système MicroCoaster : impressions, vidéos, chantiers en cours.', 'Coasters designed and built by makers on their own, outside the MicroCoaster system: prints, videos, work in progress.', 0],
      ['entraide', 'help', 'Entraide', 'Help', 'Une question, un blocage ? La communauté répond.', 'A question, a snag? The community answers.', 0],
      ['parcs', 'globe', 'Parcs et attractions', 'Parks & rides', 'Les vraies montagnes russes, celles qui nous inspirent.', 'The real coasters, the ones that inspire us.', 0],
      ['hors-sujet', 'coffee', 'Hors-sujet', 'Off topic', 'Tout le reste, dans la bonne humeur.', 'Everything else, kept friendly.', 0],
    ],
  },
];

function seed(db) {
  if (db.get('SELECT COUNT(*) AS n FROM categories').n > 0) return false;
  db.tx(() => {
    STRUCTURE.forEach((category, ci) => {
      const categoryId = db.insert(
        'INSERT INTO categories (name_fr, name_en, position) VALUES (?, ?, ?)',
        category.fr,
        category.en,
        ci
      );
      category.forums.forEach(([slug, icon, nameFr, nameEn, descFr, descEn, staffOnly], fi) => {
        db.run(
          `INSERT INTO forums (category_id, slug, icon, name_fr, name_en, desc_fr, desc_en, staff_only, position)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          categoryId,
          slug,
          icon,
          nameFr,
          nameEn,
          descFr,
          descEn,
          staffOnly,
          fi
        );
      });
    });
  });
  return true;
}

module.exports = { seed };
