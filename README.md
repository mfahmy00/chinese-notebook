# 生字簿 · Chinese notebook

A Chinese dictionary that keeps and sorts every word you look up. The plan is in [BLUEPRINT.md](BLUEPRINT.md).

Needs [Node.js](https://nodejs.org) 22.18 or newer.

| Command | What it does |
|---|---|
| `npm install` | Set up, once |
| `npm run dev` | Run the app on your computer |
| `npm run build` | Make the finished website in `dist/`, ready for any web host |
| `npm run make-icons` | Redraw the app icons (only if the design changes) |
| `npm test` | Test the functions |
| `npm run test:screen` | Test the app in a real browser (first time: `npx playwright install chromium`) |

## Publishing

The site runs on Cloudflare Workers. Once this repository is connected there (the Worker's Settings, then Builds), every change to the main branch is published by itself.

- The `name` in `wrangler.jsonc` must match the Worker's name in the Cloudflare dashboard, or publishing fails.
- The accounts database is made on the first deployment.
- Optional secrets, added in the dashboard (as secrets on the Worker, or under Settings, Builds) and never in the code: `GOOGLE_TRANSLATE_KEY` for free translation (and the site's voice, if the key may also use Google's Cloud Text-to-Speech API), and `INVITE_CODE` to limit who can sign up.
- `npx wrangler dev` runs the whole thing on your computer, server included.

## Looking after accounts

Nothing is ever removed automatically. To remove an account, open the `chinese-notebook` database in the Cloudflare dashboard (Storage & Databases, then D1), and use its Console.

See who has an account and when each was last used, the longest unused first:

```sql
SELECT name, date(seen / 1000, 'unixepoch') AS last_used FROM people ORDER BY seen;
```

Remove one, with everything it stored. This can't be undone:

```sql
DELETE FROM people WHERE name = 'their-name';
```

The words on that person's own device stay there, and they can use them to start a new account.
