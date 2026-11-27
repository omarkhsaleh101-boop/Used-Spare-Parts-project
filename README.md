# Souq Al-Asli (سوق الأصلي)

**Souq Al-Asli** is an Egyptian used automotive spare parts marketplace built for Greater Cairo (القاهرة & الجيزة) buyers, auto-parts merchants, and marketplace operators.

> **New Engineer / CTO?** Start with the [Deep Architecture & Technical Onboarding Guide](./docs/ARCHITECTURE_AND_ONBOARDING.md) or launch the interactive visual explorer at **`/architecture`** (`docs/architecture.html`) once the server is running.

---

## Product Overview

Souq Al-Asli serves three distinct user surfaces from a single Express + Supabase stack:

| Surface | Primary Routes | Language / Direction | Key Capabilities |
| :--- | :--- | :--- | :--- |
| **Buyer Storefront** | `/`, `/listing_page`, `/product_info_page`, `/buyer_account` | Arabic (`rtl`, default) + English (`ltr`) | Make/model/year vehicle search, category & price filtering, verified seller badges, product detail & purchase requests, special sourcing request intake, live order tracking. |
| **Seller Dashboard** | `/seller_dashboard`, `/seller_orders`, `/seller_products`, `/seller_product_creation`, `/seller_product_import` | Arabic (`rtl`) + English (`ltr`) | Real-time order queue (`10`/page) with desktop notifications, atomic stock reservation (`accept` / `deliver` / `cancel`), camera-assisted listing creation, CSV bulk inventory import, verified store status. |
| **Admin Control Center** | `/admin` *(direct URL only — not linked on storefront)* | English (`ltr`) | Platform KPIs, paginated listing moderation, super-admin single & CSV bulk product upload on behalf of any seller, separate Sellers & Buyers directories (verify/suspend), order overrides, custom request triage, global platform settings, immutable audit log. |
| **Interactive Architecture Explorer** | `/architecture` *(non-indexed internal docs)* | English (`ltr`) | Zoomable Mermaid system topology, 8-table ER & RLS inspector, auth/moderation/order sequence diagrams, searchable file & `/api/*` explorer. |

---

## Tech Stack Summary

- **Web Server & API (`server.js`):** Node.js 20+ (ESM), Express 4, Gzip/Brotli compression (`compression`), distributed or in-memory rate limiting (`express-rate-limit` + optional Upstash Redis via `rate-limit-store.js`), structured JSON error logging & Sentry/webhook forwarding (`error-monitoring.js`), stateless S3/R2 & Cloudinary media signing (`stateless-media.js`).
- **Frontend:** Modular vanilla JavaScript (`supabase-client.js`, `src/lib/*`, `parts-search.js`, `csv-import.js`, `order-pagination.js`, `order-notifications.js`, `camera-capture.js`, etc.) with clean directory HTML pages (`*/code.html`) and zero runtime bundler overhead.
- **Styling:** Pre-compiled Tailwind CSS v3 CLI (`src/styles/input.css` → `app.css`) with `@tailwindcss/forms` and `@tailwindcss/container-queries`.
- **Backend & Data (`supabase/`):** Supabase PostgreSQL (8 tables, strict Row Level Security, PL/pgSQL triggers & atomic RPCs), Supabase Auth (phone-mapped synthetic email/password, Google OAuth, Admin Email OTP), Supabase Realtime WebSockets (`public.orders`), and Supabase Storage (`listing-photos` bucket).
- **Offline / PWA (`sw.js`):** Service Worker (`seller-app-shell-v37`) with network-first static JS/CSS caching, cache-first icons, offline fallback (`seller-app-offline.html`), and order notification click routing.
- **Testing:** Built-in `node:test` test suite (`test/*.test.js`) covering syntax/inline HTML script parsing, HTTP routes, security headers, auth role guards, CSV import validation, SQL migration integrity, and order pagination.

---

## 5-Minute Local Quickstart

### 1. Prerequisites

- **Node.js 20+** (or Bun if preferred; `bun.lock` is tracked alongside `package.json`)
- A **Supabase project** with migrations `001` through `008` applied

### 2. Clone & Install

```sh
git clone <your-repository-url>
cd used-spare-parts
npm install
# Or, if Bun is installed:
# bun install --frozen-lockfile
```

### 3. Configure Environment Variables

Copy `.env.example` to `.env` and populate your own values (**never commit `.env` or real secrets to Git**):

```sh
cp .env.example .env
```

Required and commonly used variables (placeholders only):

```env
# Server
PORT=3000
NODE_ENV=development
SITE_URL=http://localhost:3000
ALLOWED_ORIGINS=http://localhost:3000

# Supabase (Browser-safe public config)
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_publishable_key_here

# Supabase (Server-only secret — NEVER expose to browser or client bundles)
SUPABASE_SECRET_KEY=sb_secret_your_secret_key_here

# Optional: Distributed rate limiting (recommended for multi-instance Cloud Run)
UPSTASH_REDIS_REST_URL=https://your-instance.upstash.io
UPSTASH_REDIS_REST_TOKEN=your_upstash_rest_token_here

# Optional: Error monitoring
SENTRY_DSN=https://public-key@o0.ingest.sentry.io/0
ERROR_ALERT_WEBHOOK_URL=

# Optional: External media uploads (defaults to Supabase Storage listing-photos)
MEDIA_STORAGE_PROVIDER=supabase
```

See [`.env.example`](./.env.example) for the complete list of optional S3/R2, Cloudinary, and CSP variables.

### 4. Build, Lint & Run Tests

```sh
npm run build   # Compiles Tailwind CSS (app.css) and syntax-checks all JS + inline HTML scripts
npm run lint    # Runs test/syntax.test.js across every .js and .html file
npm test        # Runs the full unit, security, schema, and HTTP route test suite
```

### 5. Start the Development Server

```sh
npm run dev
```

Open:
- **Buyer Storefront:** `http://localhost:3000`
- **Seller Dashboard:** `http://localhost:3000/seller_dashboard`
- **Admin Control Center:** `http://localhost:3000/admin`
- **Interactive Architecture Explorer:** `http://localhost:3000/architecture`

---

## Deployment & Database Migration Workflow

### Application Deployment (`main` → AI Studio / Cloud Run)

1. Push tested changes to `main` (ensure `npm run build` and `npm test` pass cleanly).
2. The hosting runtime executes `npm run build` and starts the Node.js server via `npm start` (`node server.js`), listening on `PORT` (defaults to `3000` locally, avoiding `NGINX_PORT` collisions via `resolvePort()`).
3. Configure production environment variables (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SITE_URL`, `ALLOWED_ORIGINS`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `SENTRY_DSN`) exclusively in the deployment secrets manager.
4. Verify `GET /health` returns HTTP `200` and `/api/config/public` exposes only `supabaseUrl` and `supabasePublishableKey`.

### Supabase SQL Migrations (`supabase/migrations/`)

Apply migrations strictly in numerical order (`001` → `008`) via the Supabase CLI (`supabase db push`) or the Supabase SQL Editor:

1. `001_initial_schema.sql` — Core tables (`admins`, `buyer_profiles`, `seller_profiles`, `listings`, `orders`, `custom_requests`), indexes, triggers, `transition_order_status` RPC, explicit `GRANT`s, RLS, `listing-photos` bucket, Realtime publication.
2. `002_seller_self_confirm.sql` — Seller self-confirm/unconfirm rules inside `enforce_listing_moderation_rules()`.
3. `003_update_synthetic_email_domains.sql` — Synthetic phone/buyer auth domain updates (`@buyer-login.souqalasli.com`).
4. `004_performance_and_security_hardening.sql` — Revokes direct `UPDATE` on `orders`, InitPlan-optimized RLS policies, partial browse index, `get_available_vehicle_options()` RPC.
5. `005_security_audit_hardening.sql` — Authoritative order snapshot trigger (`enforce_order_snapshot_integrity`) and hardened role helpers.
6. `006_prelaunch_security_hardening.sql` — Blocks rejected-listing bypass, locks `reserved_quantity`, restricts `seller_profiles` anonymous columns, revokes direct `anon` `INSERT` on `custom_requests`.
7. `007_admin_control_center.sql` — Adds `platform_settings`, `admin_audit_logs`, verification/suspension columns, profile flag guards, and global auto-approve support.
8. `008_verified_seller_auto_approve.sql` — Verified seller auto-approve, `submit_public_custom_request()` rate-limited RPC, explicit `service_role` grants.

> **Important Database Rules:**
> - **Next migration prefix must be `009_...`** — never duplicate an existing numeric prefix (causes `schema_migrations_pkey` collisions).
> - **Data API "Automatically expose new tables" is DISABLED** — every new table, column, or RPC must include explicit `GRANT` statements for `anon`, `authenticated`, and `service_role`, followed by `NOTIFY pgrst, 'reload schema';`.
> - **Supabase Auth Dashboard:** Keep **Confirm Email** disabled under **Authentication → Providers → Email** so phone-mapped synthetic email sign-ups work immediately, and register `<your-domain>/auth/callback` under **Authentication → URL Configuration → Redirect URLs** for Google OAuth.

---

## CSV Bulk Inventory Import

[`sample_spare_parts_import.csv`](./sample_spare_parts_import.csv) shows the supported import format (including one intentionally invalid row for parser testing). `partName`, `make`, `model`, and a positive numeric `price` are required; `quantity`, when provided, must be a positive whole number. Both sellers (`/seller_product_import`) and super-admins (uploading on behalf of a seller in `/admin`) reuse the shared parser in [`csv-import.js`](./csv-import.js).

---

## Further Documentation

- **[Deep Technical Handoff & Architecture Guide (`docs/ARCHITECTURE_AND_ONBOARDING.md`)](./docs/ARCHITECTURE_AND_ONBOARDING.md)** — Mermaid topology, ER diagram, order lifecycle sequence diagram, security guardrails, and prioritized CTO roadmap.
- **[Interactive Architecture Explorer (`docs/architecture.html`)](./docs/architecture.html)** — Open `/architecture` in your browser for zoomable diagrams, clickable component inspection, RLS matrices, and a searchable file/API reference.
