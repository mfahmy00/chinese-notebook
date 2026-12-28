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
- Optional secrets, added in the dashboard and never in the code: `GOOGLE_TRANSLATE_KEY` for free translation, and `INVITE_CODE` to limit who can sign up.
- `npx wrangler dev` runs the whole thing on your computer, server included.
