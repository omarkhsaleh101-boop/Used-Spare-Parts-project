# Souq Al-Asli

A marketplace for used automotive parts. Buyers browse listings and
request orders; sellers maintain inventory and respond to orders. Supabase
(PostgreSQL, Supabase Auth, Supabase Realtime, and Supabase Storage) holds
account, listing, order, and custom request data.

## Run locally

Use Node.js 20 or newer. Install dependencies with `bun install --frozen-lockfile`
if Bun is available (the repository tracks `bun.lock`), or `npm install`. Then:

```sh
npm run dev
```

Open http://localhost:3000. Set `PORT` to use another port. Configure
`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and (server-side only)
`SUPABASE_SECRET_KEY` via environment variables (see [`.env.example`](./.env.example)).

The project serves static HTML with Express. The clean routes in
[`server.js`](./server.js) serve each directory's `code.html`. The browser loads
shared JavaScript and the local `@supabase/supabase-js` UMD bundle (`/vendor/supabase.js`)
via [`src/lib/supabase.js`](./src/lib/supabase.js) and [`supabase-client.js`](./supabase-client.js).

Sellers land on Orders at `/seller_dashboard` (also available at
`/seller_orders`). `/seller_dashboard?view=products` contains inventory and
product entry links (also available at `/seller_products`). The Orders page
displays 10 orders per page; counts and notifications cover the complete
subscribed order list.

## Checks

```sh
npm run lint   # syntax-check JavaScript and inline scripts; not a style linter
npm test       # unit, security, schema, and HTTP route tests
npm run build  # runs both checks
```

## Supabase and deployment

- Apply all SQL migrations in [`supabase/migrations/`](./supabase/migrations/) in order
  (`001_initial_schema.sql` through `006_prelaunch_security_hardening.sql`) using the
  Supabase CLI (`supabase db push`) or the Supabase SQL Editor before launching.
- [`src/lib/supabase.js`](./src/lib/supabase.js) initializes the browser-safe
  Supabase client using ONLY the Publishable Key (`sb_publishable_...`).
- [`src/lib/supabase-server.js`](./src/lib/supabase-server.js) initializes the
  server-only admin client using `process.env.SUPABASE_SECRET_KEY` (`sb_secret_...`)
  and is blocked from browser access by Express.
- Configure `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`,
  `ALLOWED_ORIGINS`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and
  `SENTRY_DSN` in your hosting environment before going live.
- Disable **Confirm Email** under **Authentication → Providers → Email** in the
  Supabase Dashboard so phone-mapped email/password sign-up works immediately,
  configure Google OAuth plus Redirect URLs under **Authentication → URL Configuration**,
  enable CAPTCHA/Rate Limits under **Authentication → Attack Protection**, and verify
  daily backups under **Database → Backups**.

## CSV import

[`sample_spare_parts_import.csv`](./sample_spare_parts_import.csv) demonstrates
the expected columns and includes one intentionally invalid row. `partName`,
`make`, `model`, and a positive numeric `price` are required; `quantity`, when
provided, must be a positive whole number. Valid rows are bulk-upserted as
pending seller listings.
