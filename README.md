<div align="center">

<p>
  <img src="docs/langues/fr-on.png" alt="Français, page affichée" width="150" />
  <a href="README.en.md"><img src="docs/langues/en-off.png" alt="Read this page in English" width="150" /></a>
</p>

<img src="docs/banniere.png" alt="MicroCoaster Forum" width="100%">

</div>

**Le forum de la communauté MicroCoaster : discussions par forums, support par demandes privées, modération, en français et en anglais.**

## À quoi ça sert

Le Discord sert à discuter en direct. Le forum garde ce qui doit rester : les réalisations, les guides, les réponses aux questions qui reviennent, et les échanges privés avec l'équipe pour une commande ou une garantie.

## Ce qu'il contient

- **Forums** : catégories, sujets, réponses en Markdown, étiquettes (question, réalisation, guide…), sujets épinglés, verrouillés, résolus.
- **Vie du forum** : réactions, mentions `@pseudo`, citations, images jointes, suivi de sujets, non-lus, notifications en direct, recherche plein texte.
- **Support** : demandes privées numérotées (`MC-0001`), catégories, priorité, responsable, notes internes réservées à l'équipe, file d'attente.
- **Modération** : signalements, silence et bannissement à durée, journal des actions, rôles (membre, premium, support, modération, équipe).
- **Administration** : catégories et forums modifiables depuis le site.
- **Interface** : français et anglais, thème clair et sombre, utilisable au téléphone.

## Lancer en local

```bash
npm install
npm run demo   # facultatif : membres, sujets et demandes fictifs
npm start
```

Le forum écoute sur `http://localhost:3000`, ou sur `PORT`. Il faut Node.js 22.13 ou plus récent : la base SQLite est celle fournie avec Node, il n'y a rien d'autre à installer.

`npm run demo` ne remplit qu'une base vide et refuse de tourner en production. Il affiche le mot de passe commun des comptes fictifs.

## Mettre en ligne

Copiez `.env.example` vers votre configuration et réglez au moins :

| Variable | Rôle |
| --- | --- |
| `NODE_ENV=production` | cookies sécurisés, cache des pages |
| `PUBLIC_URL` | adresse du forum, pour refuser les requêtes venues d'ailleurs |
| `ADMIN_EMAIL` | le compte qui s'inscrit avec cette adresse devient administrateur |
| `TRUST_PROXY=1` | derrière nginx, Caddy ou Cloudflare |
| `DATA_DIR` | dossier de la base et des images envoyées |

Tout ce qu'il faut sauvegarder tient dans `DATA_DIR` : le fichier `forum.db` et le dossier `uploads/`.

## Organisation du code

| Chemin | Contenu |
| --- | --- |
| `server.js` | démarrage et arrêt propre |
| `src/app.js` | application Express, en-têtes de sécurité, erreurs |
| `src/schema.sql`, `src/db.js` | schéma et accès à la base |
| `src/auth.js` | mots de passe, sessions, rôles, limitation de débit |
| `src/forum.js` | sujets, messages, réactions, notifications, compteurs |
| `src/markdown.js` | rendu sûr des messages |
| `src/live.js` | temps réel (Server-Sent Events) |
| `src/routes/` | une route par domaine : forums, sujets, membres, support, modération |
| `views/`, `public/` | pages EJS, feuille de style, script du navigateur |
| `locales/` | textes français et anglais |

## Tests

```bash
npm test
```

## Ce qui n'est pas encore là

- L'envoi d'e-mails : pas de vérification d'adresse ni de mot de passe oublié. Un membre qui perd son mot de passe doit passer par l'équipe.
- La connexion avec un compte de la Web App ou de Discord.

## Identité visuelle

Polices hébergées avec le forum : Bricolage Grotesque (titres), Instrument Sans (texte), JetBrains Mono (cotes et références). Les photos viennent du site officiel ; leur provenance est notée dans `public/img/photos/SOURCES.md` et `scripts/photos.py` les redimensionne et les convertit.

Écrit en Node.js et Express. Licence MIT.

---

<sub>MicroCoaster · Auteur : Cybertrist</sub>
