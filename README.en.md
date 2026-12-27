<div align="center">

<p>
  <a href="README.md"><img src="docs/langues/fr-off.png" alt="Lire cette page en français" width="150" /></a>
  <img src="docs/langues/en-on.png" alt="English, current page" width="150" />
</p>

<img src="docs/en/banniere.png" alt="MicroCoaster Forum" width="100%">

</div>

**The MicroCoaster community forum: boards and threads, private support requests, moderation, in French and English.**

## What it is for

Discord is for live chat. The forum keeps what should last: showcases, guides, answers to recurring questions, and private conversations with the team about an order or a warranty.

## What it includes

- **Forums**: categories, threads, Markdown replies, labels (question, showcase, guide…), pinned, locked and solved threads.
- **Community**: reactions, `@username` mentions, quotes, image attachments, thread following, unread tracking, live notifications, full-text search.
- **Support**: numbered private requests (`MC-0001`), categories, priority, owner, internal notes for the team only, a queue.
- **Moderation**: reports, timed mutes and bans, action log, roles (member, premium, support, moderator, team).
- **Administration**: categories and forums editable from the site.
- **Interface**: French and English, light and dark themes, usable on a phone.

## Run locally

```bash
npm install
npm run demo   # optional: sample members, threads and requests
npm start
```

The forum listens on `http://localhost:3000`, or on `PORT`. It needs Node.js 22.13 or newer: the SQLite database ships with Node, so there is nothing else to install.

`npm run demo` only fills an empty database and refuses to run in production. It prints the shared password of the sample accounts.

## Deploy

Copy `.env.example` into your configuration and set at least:

| Variable | Purpose |
| --- | --- |
| `NODE_ENV=production` | secure cookies, view cache |
| `PUBLIC_URL` | the forum address, used to reject requests from other sites |
| `ADMIN_EMAIL` | the account that signs up with this address becomes administrator |
| `TRUST_PROXY=1` | behind nginx, Caddy or Cloudflare |
| `DATA_DIR` | folder for the database and uploaded images |

Everything to back up lives in `DATA_DIR`: the `forum.db` file and the `uploads/` folder.

## Tests

```bash
npm test
```

## Not there yet

- Email: no address verification and no password reset. A member who loses their password has to go through the team.
- Signing in with a Web App or Discord account.

## Visual identity

Fonts are hosted with the forum: Bricolage Grotesque (headings), Instrument Sans (text), JetBrains Mono (figures and references). Photos come from the official site; their origin is listed in `public/img/photos/SOURCES.md` and `scripts/photos.py` resizes and converts them.

Written in Node.js and Express. MIT licence.

---

<sub>MicroCoaster · Author: Cybertrist</sub>
