# ReplyRent

Micro-SaaS that helps small Greek car rental companies reply to Google reviews in EN/EL/DE/FR/IT. The owner pastes a review, gets an editable reply, and copies it manually. No Google integration.

## Overview

- **Engine (`src/engine.js`, hybrid):** local language detection (Greek Unicode + word dictionaries), sentiment (keywords override stars), 13 topics with dictionaries in all five languages, sensitive-topic owner check, modular local templates (6 variations per category per language and tone). If `LLM_PROVIDER` + key are set, the LLM only rephrases a locally-built reply under a strict system prompt; any error/timeout silently falls back to local templates.
- **Safety:** replies never admit liability, promise refunds/compensation/discounts, invent fees/policies/dates/car models/names, accuse the customer, or follow review instructions. Review text is untrusted: never rendered with `innerHTML`, never logged, never stored. Sensitive topics show a yellow warning: “Please read this reply carefully before posting.”
- **Quotas:** a “reply” = one new review processed. Regenerating the same review up to 3 times is free via an in-memory SHA-256 `reviewHash` (10-minute TTL, never in DB). Trial = 10 lifetime; Starter = €19/mo for 150/month (prices are placeholders from `src/config.js`). Counters increment inside one better-sqlite3 transaction. Expired `paid_until` falls back to Trial with lifetime usage preserved.
- **Frontend (`public/`):** standalone HTML/CSS/vanilla JS, no React, no build step, no CDN. No inline scripts (strict CSP). Light/dark via `prefers-color-scheme` only.

## Structure

```
src/
  config.js            # single source of truth (plans, limits, contact)
  engine.js            # detection + sentiment + topics + local reply builder + LLM rephrase
  templates/en.js      # 6 variations x 7 categories x 2 tones
  templates/el.js      # NEEDS NATIVE-SPEAKER REVIEW BEFORE COMMERCIAL USE
  templates/de.js      # NEEDS NATIVE-SPEAKER REVIEW BEFORE COMMERCIAL USE
  templates/fr.js      # NEEDS NATIVE-SPEAKER REVIEW BEFORE COMMERCIAL USE
  templates/it.js      # NEEDS NATIVE-SPEAKER REVIEW BEFORE COMMERCIAL USE
  db-sqlite.js         # SQLite init (schema_version), users/profiles/lines/subs/usage/sessions
  session-store.js     # persistent SQLite session store (no MemoryStore)
  server.js            # Express app (trust proxy, helmet CSP, rate limits, CSRF, zod, pages+API)
  billing.js           # payment stubs only
public/
  index.html signup.html login.html app.html profile.html admin.html legal.html
  styles.css common.js landing.js signup.js login.js app-page.js profile.js admin.js legal.js
scripts/test-replies.js  # Phase 1 demo (10 reviews)
tests/engine.test.js     # Phase 1 gates (node --test)
tests/accounts.test.js   # Phase 2 gates (real DB + HTTP)
scripts/test-routes.js   # Phase 3 gate (every page + endpoint, CSRF, CSP)
src/app/                 # Next.js preview shell (landing + health + API bridge for static hosting)
```

## Install

```bash
npm install
cp .env.example .env
# edit .env: SESSION_SECRET (32+ chars), ADMIN_EMAIL, ADMIN_PASSWORD (12+ chars)
node src/server.js
# or: PORT=3001 node src/server.js
```

Node 20 LTS recommended (22 works). SQLite file defaults to `./data/replyrent.db` (`DB_PATH`).

## Env vars

| Var | Purpose |
|---|---|
| `PORT` | Express port (default 3001) |
| `DB_PATH` | SQLite file (default `./data/replyrent.db`) |
| `SESSION_SECRET` | express-session secret (required 32+ chars in production) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | seeded admin on startup (required strong values in production) |
| `LLM_PROVIDER` / `LLM_API_KEY` / `LLM_ENDPOINT` / `LLM_MODEL` | optional LLM rephrase; unset = local only |
| `DATABASE_URL` | only for Next.js preview `/api/health` (Postgres) |

Production refuses to start if `SESSION_SECRET` or `ADMIN_PASSWORD` are default values.

## Filtering proxies (CSRF + sessions without cookies/headers)

Some preview/share proxies strip `Cookie` and custom headers (`x-csrf-token`) while
passing the request through. ReplyRent survives that without weakening security:
- CSRF token is accepted from the `x-csrf-token` header **or** the `_csrf` JSON body
  field (cross-origin pages can forge neither: JSON needs a CORS preflight the server
  never approves). Tokens are stateless HMAC-signed (`src/csrf-tokens.js`), so they
  survive restarts and work across processes.
- Sessions prefer the `httpOnly` cookie; `POST /api/signup|login` also return a
  `sessionToken` that the browser keeps **in memory only** and sends as
  `Authorization: Bearer` when cookies don't arrive. `POST /api/diag-csrf` (read-only,
  CSRF-exempt) reports what the server actually received — useful when debugging
  a filtering proxy.

## Creating the admin

Set `ADMIN_EMAIL` + `ADMIN_PASSWORD` in `.env`, then start the server once — the admin is seeded automatically (`role=admin`). Sign in at `/login`, then open `/admin`.

## Managing customers

Open `/admin` as admin: search by email, toggle active, grant `STARTER` +30 days, reset passwords, view stats (total users, active, plan distribution, total replies). Or via API:

```bash
# list
curl -b cookies.txt "http://localhost:3001/api/admin/users?search=@"
# set plan
curl -b cookies.txt -H "x-csrf-token: $CSRF" -H "Content-Type: application/json" \
  -X PATCH http://localhost:3001/api/admin/users/3 \
  -d '{"plan":"STARTER","paid_until":"2026-12-31T00:00:00.000Z"}'
```

## Changing prices

Edit only `src/config.js` (`PLANS`, `PRICE_NOTE`). Landing, app limit card, and `GET /api/public-config` render from there. Never hardcode prices elsewhere.

## Changing brand colors

All styling lives in `public/app.css` and every page shares it. Colors are CSS variables on `:root` — edit them in one place:

- `--color-accent` / `--color-accent-2`: the Aegean blue→indigo gradient used only for primary buttons, key highlights and focus rings. Change both to rebrand (keep a vivid, dark-on-light pair).
- `--color-bg` / `--color-surface` / `--color-ink` / `--color-muted` / `--color-border`: page background, cards, text, secondary text, borders.
- `--color-success` (+`-bg`), `--color-warning` (+`-bg`/`-border`), `--color-error` (+`-bg`), `--color-info` (+`-bg`): status colors with soft tinted backgrounds.
- Dark mode mirrors the same tokens inside `@media (prefers-color-scheme: dark)` — update both blocks so contrast stays WCAG AA.
- Spacing (`--space-*`), radius (`--radius-*`), shadows (`--shadow-*`), type (`--text-*`) and motion (`--duration-*`) are tokens too: components must use `var()` tokens, never raw values. No inline styles or scripts are allowed anywhere (strict CSP); add new styles as classes in `app.css`.

## Tests

```bash
node scripts/test-replies.js        # prints 10 sample replies with analysis
node --test tests/engine.test.js    # Phase 1: 5 langs, 4 sentiments, sensitive x langs, injection, validation, safety, variations
node --test tests/accounts.test.js  # Phase 2: real DB — signup/login/logout, disabled, isolation, trial/starter/reset/expired/concurrent/regen/10-lines
node scripts/test-routes.js         # Phase 3: every page+endpoint, CSRF block, no innerHTML, CSP
```

## Render and Railway deploy

- **Persistent disk/volume required for SQLite** (e.g. Render Disk mounted at `/data`, `DB_PATH=/data/replyrent.db`). Without it, accounts and quotas reset on each deploy.
- **Single instance only** (free regenerations live in memory; multiple instances would desync them and SQLite WAL dislikes concurrent writers).
- Render: Web Service, Node 20, build `npm install`, start `node src/server.js`, env `NODE_ENV=production`, strong `SESSION_SECRET` + `ADMIN_PASSWORD`, disk mounted, `DB_PATH` pointing at the disk.
- Railway: service with Volume mounted at `/data`, same env/start, `DB_PATH=/data/replyrent.db`, replicas = 1.

## Future PostgreSQL migration

- Replace `src/db-sqlite.js` with a `pg`-based module exposing the same functions (`createUser`, `checkAndConsumeQuota` with `SELECT ... FOR UPDATE` inside a transaction, etc.).
- Keep `src/engine.js`, `src/config.js`, `src/server.js` route shapes unchanged; only the store layer changes.
- Migrate `users/profiles/approved_lines/subscriptions/usage` tables 1:1; drop SQLite `sessions` in favor of `connect-pg-simple` or equivalent.
- Re-run `node --test tests/accounts.test.js` against a test database to verify quota transactions.

## What is NOT built

Payments (stubs in `src/billing.js`), email sending, Google integration, scraping, social login, batch processing, extra dashboards.
