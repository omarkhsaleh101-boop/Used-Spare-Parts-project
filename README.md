# Souq Al-Asli (سوق الأصلي)

**Souq Al-Asli** is a bilingual (**Arabic RTL** default / **English LTR**) automotive spare parts marketplace connecting verified Egyptian auto-parts sellers (Greater Cairo hubs in Cairo & Giza) with drivers and workshops across all 27 Egyptian governorates.

> **New Engineer?** Read the full [System Architecture & Engineer Handoff Guide](./docs/ARCHITECTURE_AND_ONBOARDING.md) or launch the interactive architecture viewer at **`/architecture`** (`docs/architecture.html`) once the local server is running.

---

## 1. Tech Stack

| Layer | Technology & Key Files |
| :--- | :--- |
| **Runtime & Server** | Node.js 20+ (ESM), Express 4 (`server.js`), Gzip/Brotli compression (`compression`), tiered rate limiting (`express-rate-limit` + optional Upstash Redis via `rate-limit-store.js`), structured error reporting (`error-monitoring.js`) |
| **Database, Auth & Storage** | Supabase PostgreSQL (`supabase/migrations/001`–`025`, application tables, strict RLS, atomic RPCs), Supabase Auth (phone-mapped synthetic email/password, Google OAuth, Admin Email OTP), Supabase Realtime (`public.orders`), Supabase Storage (`listing-photos` bucket) with optional S3/R2 or Cloudinary presigned uploads (`stateless-media.js`) |
| **Frontend** | Multi-page HTML (`*/code.html`) + modular vanilla ES modules (`supabase-client.js`, `visual-finder-ui.js`, `admin-dashboard.js`, `handwritten-sheet-ui.js`, `src/lib/*`) — zero client bundler required |
| **Styling** | Pre-compiled Tailwind CSS v3 CLI (`src/styles/input.css` → `app.css`) with `@tailwindcss/forms` and `@tailwindcss/container-queries` |
| **AI Vision Scanner** | `@google/genai` server-side proxy (`POST /api/scan-handwritten-sheet`, `src/lib/gemini-handwritten-server.js`) extracting structured Inventory & Sales Order sheets from handwritten Arabic/English photos |
| **Spreadsheets** | `exceljs` (`src/lib/import-workbook.js`, `csv-import.js`) for Arabic dropdown XLSX templates, XLSX parsing, and RFC-4180 CSV bulk imports |
| **PWA & Offline Caching** | Service Worker (`sw.js`, cache `seller-app-shell-v94`), manifest (`seller-app.webmanifest`), offline fallback (`seller-app-offline.html`), and desktop order notifications (`src/features/orders/order-notifications.js`) |
| **Testing** | Built-in `node:test` runner across 45 test suites (`npm test`) plus full JS & inline HTML syntax checks (`npm run lint` / `test/syntax.test.js`) |

---

## 2. Project Structure

```text
.
├── server.js                      # Express app: HTML routes, static asset allowlists, security headers, REST APIs
├── supabase-client.js             # Browser data, auth, realtime & storage facade
├── product-categories.js          # Single source of truth: 10 Main Categories, 107 Sub-parts, positions, aliases
├── visual-finder-ui.js            # Interactive 2D Visual Car Explorer (/explorer) UI controller
├── admin-dashboard.js             # English-only Admin Control Center (/admin) controller
├── admin-helpers.js               # Admin validation & bulk listing helpers
├── handwritten-sheet-ui.js        # Client-side image compression + human-in-the-loop review modal for AI scanner
├── csv-import.js                  # Shared CSV parser, header mapper & row validator (sellers + admins)
├── parts-search.js / parts-search-ui.js / search-bar-enhanced.js
│                                  # Bilingual search normalization, fuzzy Arabic matching & voice/recent search
├── buyer-navigation.js / seller-auth-guard.js / seller-locale.js / platform-settings-ui.js
│                                  # Shared navigation, auth guards, AR/EN locale switcher & site banner/maintenance
├── order-date.js / order-number.js / order-pagination.js / order-notifications.js
│                                  # Order formatting, pagination (10/page) & desktop alerts
├── camera-capture.js / media-storage.js / stateless-media.js / bulk-inventory-actions.js
│                                  # Photo capture, storage uploads & bulk seller inventory actions
├── client-cache.js / html-utils.js / limits-and-guards.js / network-guards.js / skeleton-loaders.js
│                                  # XSS escaping, request timeouts, payload caps & skeleton loaders
├── sw.js / seller-app.webmanifest / seller-app-offline.html / seller-app-install.js
│                                  # Service worker, PWA manifest & install prompt
├── home_page/code.html            # Buyer landing page (served at /, /home, /index.html)
├── listing_page/code.html         # Marketplace browse & filter catalog (/listing_page, /parts)
├── product_info_page/code.html    # Product detail, alternative offers, WhatsApp/Call leads & guest order modal
├── visual_finder/code.html        # Interactive Visual Car Explorer (/explorer, /visual_finder)
├── sellers_page/code.html         # Verified sellers directory & Google Map view (/sellers)
├── seller_profile/code.html       # Public seller storefront, warranty policy & ratings (/seller_profile)
├── buyer_account/code.html        # Buyer profile, order history & guest-order claiming (/buyer_account)
├── account_access/code.html       # Unified buyer/seller sign-in & sign-up chooser (/account_access)
├── login/code.html                # Seller login/signup page (/login)
├── seller_dashboard/code.html     # Seller order queue, inventory, ROI stats & warranty settings (/seller_dashboard)
├── seller_account/code.html       # Seller store profile, specialties & map pin editor (/seller_account)
├── seller_product_creation/code.html  # Single listing creation with camera capture & AI sheet scan
├── seller_product_import/code.html    # CSV/XLSX bulk inventory import & template download
├── admin/code.html                # English-only Admin Control Center (/admin)
├── src/
│   ├── data/
│   │   ├── egypt-vehicles.json    # 61 vehicle makes, 572 models (years 1980–2027)
│   │   └── visualDiagrams.js      # Pin coordinates, leader lines & SVG hitZones for all 11 explorer plates
│   ├── lib/                       # Pure shared domain modules (ESM)
│   │   ├── supabase.js / supabase-server.js       # Browser-safe & server-only Supabase clients
│   │   ├── visual-diagrams.js                     # Diagram availability, URL state & smart set-matching
│   │   ├── gemini-handwritten-server.js           # Server-only Gemini Vision scanner client
│   │   ├── handwritten-sheet-scanner.js           # Prompts, JSON schema & Arabic numeral/bundle reconciliation
│   │   ├── order-leads-shipping.js                # Guest order validation, WhatsApp leads, ROI & 27 governorates
│   │   ├── import-workbook.js                     # ExcelJS XLSX template builder & workbook parser
│   │   ├── seller-onboarding-checklist.js         # Printable A4 RTL seller catalog checklist generator
│   │   ├── vehicle-catalog.js / vehicle-combobox.js / nested-vehicle-search.js
│   │   ├── product-card.js / part-condition.js / part-placeholders.js / part-placeholder-svgs.js
│   │   ├── ratings.js / warranty-policy.js / seller-specialties.js / seller-location-map.js
│   │   ├── supply-moderation.js / dummy-catalog.js
│   └── styles/input.css           # Tailwind CSS source compiled into /app.css
├── public/
│   └── diagrams/                  # 11 static 16:9 cutaway plates (full-car.jpg + all 10 category plates)
├── locales/en.json                # Arabic-to-English UI translation dictionary
├── supabase/migrations/           # Sequential SQL migrations 001_... through 025_...
├── docs/
│   ├── ARCHITECTURE_AND_ONBOARDING.md  # Full system architecture & engineer handoff guide
│   └── architecture.html          # Interactive Mermaid diagram & API explorer (served at /architecture)
└── test/                          # 45 node:test suites + syntax.test.js
```

---

## 3. Local Setup & Running

### Prerequisites
- **Node.js 20+** (tested on Node.js 22; ESM enabled via `"type": "module"`)
- A **Supabase project** with SQL migrations `001` through `025` applied in order

### Install & Configure
```bash
git clone <your-repository-url>
cd used-spare-parts
npm install
cp .env.example .env
```

Fill in `.env` with your credentials (**never commit `.env` or real secrets**).

### Commands
| Command | What It Does |
| :--- | :--- |
| `npm run dev` | Starts the Express server locally on `http://localhost:3000` (`PORT=3000 node server.js`) |
| `npm run build:css` | Compiles and minifies `src/styles/input.css` into `app.css` via Tailwind CSS CLI |
| `npm run lint` | Runs `test/syntax.test.js` to validate syntax across all `.js` files and inline HTML `<script>` blocks |
| `npm run build` | Runs `npm run build:css && npm run lint` |
| `npm start` | Starts the production Express server (`node server.js`) |
| `npm test` | Runs all 45 unit, API, security, schema, and UI contract test suites via `node:test` |

### Environment Variables (see `.env.example`)
| Variable | Required | Scope | Purpose |
| :--- | :---: | :--- | :--- |
| `PORT` | Optional | Server | HTTP port (default `3000`; safely ignores `NGINX_PORT`) |
| `NODE_ENV` | Optional | Server | `development`, `production`, or `test` |
| `PROTOTYPE_CHECKOUT_ENABLED` | Optional | Server | Set to `true` for the provider-free manual acceptance-test flow for all accounts, including production. Disabled by default; never collects real payments or requests courier pickup. Do not enable for a public launch. |
| `APP_URL` | Recommended | Server | Canonical public base URL for SEO tags, sitemap, and OAuth callbacks |
| `ALLOWED_ORIGINS` | Recommended | Server | Comma-separated allowed origins for state-changing `/api/*` requests |
| `CSP_HEADER_VALUE` | Optional | Server | Custom `Content-Security-Policy` override |
| `SUPABASE_URL` | Required (Prod) | Public | Supabase project URL (also accepts `VITE_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL`) |
| `SUPABASE_PUBLISHABLE_KEY` | Required (Prod) | Public | Browser-safe `sb_publishable_...` key served via `/api/config/public` |
| `SUPABASE_SECRET_KEY` | Required (Prod) | **Server-only** | `sb_secret_...` key for `/api/admin/*`, guest orders, leads, and server RPCs |
| `GEMINI_API_KEY` | Optional* | **Server-only** | Required for the handwritten sheet scanner and AI photo analysis (`POST /api/seller/analyze-photo`) |
| `VITE_GOOGLE_MAPS_API_KEY` | Optional* | Public / Server | Enables Google Maps on `/sellers` & seller pin geocoding (`GOOGLE_MAPS_API_KEY` also read on server) |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Optional | **Server-only** | Distributed rate-limit store for multi-instance deployments (falls back to in-memory) |
| `MEDIA_STORAGE_PROVIDER` | Optional | Server | Override upload target: `s3`, `cloudinary`, or `supabase-storage` (auto-detects by default) |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_BASE_URL` | Optional | **Server-only** | Cloudflare R2 / AWS S3 presigned media uploads |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_UPLOAD_PRESET`, `CLOUDINARY_FOLDER` | Optional | Server | Cloudinary direct browser uploads |
| `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE` | Optional | **Server-only** | Server & browser error reporting via `error-monitoring.js` |

### Local Entry Points
- **Buyer Storefront:** `http://localhost:3000/`
- **Interactive Visual Car Explorer:** `http://localhost:3000/explorer`
- **Seller Dashboard:** `http://localhost:3000/seller_dashboard`
- **Admin Control Center:** `http://localhost:3000/admin` *(English-only, not linked on storefront)*
- **Interactive Architecture Viewer:** `http://localhost:3000/architecture` *(non-indexed)*

---

## 4. Key Features Index

For deep technical specifications, database diagrams, API contracts, and onboarding priorities, see **[`docs/ARCHITECTURE_AND_ONBOARDING.md`](./docs/ARCHITECTURE_AND_ONBOARDING.md)**:

- **2-Level Spare Parts Taxonomy & Position System** — 10 main categories, 107 sub-parts, 4 position presets (`none`, `4_corners`, `front_rear`, `left_right`), consumable toggling (`SHOW_CONSUMABLES`), bilingual `search_aliases`, and smart set-matching (`product-categories.js`).
- **Interactive Visual Car Explorer (`/explorer`)** — 11 built-in `16:9` cutaway plates (`public/diagrams/`), clickable SVG `hitZones` polygons, pinpoint leader lines, mobile zoom counter-scaling, and live vehicle/stock synchronization (`src/data/visualDiagrams.js`, `visual-finder-ui.js`).
- **AI Handwritten Sheet Scanner (`/api/scan-handwritten-sheet`)** — Compresses photos in-browser and uses Gemini Vision structured JSON extraction for both **Inventory** and **Sales Orders** with Arabic-Indic numeral normalization, bundle pricing reconciliation, and human review (`handwritten-sheet-ui.js`, `src/lib/handwritten-sheet-scanner.js`).
- **Seller photo workflow** — The dashboard highlights pending proof requests and missing-photo listings, and offers batch capture with optional vehicle context, WebP compression, AI-assisted review and partial publishing. The queue and inventory currently use the dashboard's latest-500 order and listing limits. Proof submission requires two photos or a video. Photo-response timing begins when migration `023` is deployed; it covers requests in `orders`, not legacy guest fallback records. A verified shop's profile, product seller card and directory card show a light-blue median-response badge only after at least five responses in 90 days and only when the median is at most 60 minutes. Migration `024` adds the directory's single batched metric lookup. Historical requests are not backfilled.
- **Inventory capture choices** — From the seller dashboard or bulk-import page, the inventory scanning dialog offers both handwritten stock-sheet scanning and quick photo capture of individual parts. Switching to quick capture closes the sheet scanner after confirmation if it contains unsaved work. Batch vehicle details apply to new and existing rows without overwriting per-part edits (make and model are treated as a pair). Photo analysis starts during image preparation and runs up to two requests concurrently; it falls back to `gemini-3.5-flash-lite` on a 503 from `gemini-3.1-flash-lite`. Both models require access under the configured Gemini API key.
- **Manual pre-launch checkout** — Apply migrations `025`, `026`, `027`, then `028` and `029` before deploying this flow, and keep `PROTOTYPE_CHECKOUT_ENABLED=true` throughout test orders' lifecycles. Do not rerun migrations `025` or `026` if already applied. In Admin Settings configure shipping rates by destination and package size. The buyer approves the photos, selects a payment method, and clicks **ادفع الآن** to immediately record payment of the read-only item-plus-shipping total, without provider verification. The seller then clicks **تأكيد الشحن**, optionally entering a tracking number (no `DEMO-` prefix required). Shipment is recorded immediately and never advances to delivered automatically. Buyer and seller order lists display the recorded paid/shipped state. A visible pre-launch notice explains that no money moves and no courier is contacted; do not enter real payment credentials. Historical `demo_*` tables and routes retain their names to isolate test records from real payment and shipping records. This is a live-like acceptance-test workflow, **not a public-launch payment integration**. It supports database-backed orders, not legacy fallback orders. Disable the flag and replace manual confirmation with provider verification before public launch; disabling it does not convert test records into real transactions.
- **Package selection and proof saving** — Select **حجم الطرد للشحن**, then save the inspection photos. The package size is saved with the proof, restored when reopening capture, and can be changed before payment. A size-only change preserves buyer approval; changing the media requires approval again. Refreshing payment status preserves unsaved selections. Save feedback appears immediately below the save button; missing package size is highlighted before submission.
- **CSV/XLSX Bulk Import & Printable A4 Onboarding Checklist** — Arabic ExcelJS dropdown workbooks (`GET /api/import-template.xlsx`, `POST /api/import/parse-xlsx`), CSV batch upserts (`csv-import.js`), and a `@media print` A4 RTL seller inventory checklist (`src/lib/seller-onboarding-checklist.js`).
- **Zero-Login Guest Orders, Lead Tracking & Nationwide Shipping Monitor** — Direct `طلب شراء` checkout without mandatory sign-up, automatic phone-based order claiming upon later buyer registration, silent WhatsApp/Call ROI tracking (`public.seller_leads`), and Admin nationwide shipping monitoring across all 27 Egyptian governorates (`src/features/orders/order-leads-shipping.js`).
- **Seller Verification, Dynamic Warranties & Moderated Reviews** — Per-seller warranty policies (`src/features/listings/warranty-policy.js`), automatic star ratings + admin-moderated written reviews (`src/features/orders/ratings.js`), and verified-seller listing auto-approval.
