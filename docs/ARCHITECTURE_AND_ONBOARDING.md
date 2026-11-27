# Souq Al-Asli (سوق الأصلي) — Architecture & Technical Onboarding Guide

> **Audience:** Incoming CTO & Senior Software Engineers  
> **Companion Tool:** Start the app (`npm run dev`) and open **`/architecture`** (`docs/architecture.html`) for a live, zoomable, interactive version of these diagrams, RLS matrices, and searchable API reference.

---

## 1. Platform Overview & Surface Boundaries

Souq Al-Asli is an Egyptian used automotive spare parts marketplace operating across Greater Cairo (القاهرة & الجيزة). The architecture deliberately keeps runtime complexity low — a single stateless Node.js/Express application serving modular vanilla JS pages backed by a hardened Supabase PostgreSQL database — while enforcing strict security boundaries at the database (RLS + `SECURITY DEFINER` triggers/RPCs) and server (secret isolation, origin validation, rate limiting) layers.

- **Buyer Storefront (`/`, `/listing_page`, `/product_info_page`, `/buyer_account`):** Arabic RTL by default with English LTR support (`seller-locale.js`, `locales/en.json`). Reads public catalog directly via Supabase PostgREST using the publishable key; writes orders through authenticated PostgREST (guarded by BEFORE INSERT snapshot trigger) and submits custom sourcing requests through Express `POST /api/custom-requests` (with SQL RPC fallback).
- **Seller Portal (`/seller_dashboard`, `/seller_orders`, `/seller_products`, `/seller_product_creation`, `/seller_product_import`):** Bilingual merchant workspace with real-time order WebSockets, inventory tracking toggle (`sync_seller_track_inventory`), camera-captured listing photos (`camera-capture.js`), and bulk CSV import (`csv-import.js`).
- **Admin Control Center (`/admin`):** English-only internal operations portal. Not linked anywhere on the public storefront; authenticated via Google OAuth or Email OTP (`POST /api/admin/auth/send-otp`) and verified against `public.admins` plus the super-admin bootstrap email. Privileged mutations (user listing, suspension, seller verification, team management, on-behalf listing uploads, photo cleanup on listing delete) run through Express `/api/admin/*` routes backed by `SUPABASE_SECRET_KEY`.

---

## 2. System Topology

```mermaid
flowchart TD
    subgraph Clients["Browser Clients (Desktop & Mobile)"]
        Buyer["Buyer Storefront<br/>AR RTL / EN LTR<br/>home_page, listing_page, product_info_page, buyer_account"]
        Seller["Seller Dashboard<br/>Inventory, Orders & CSV Import<br/>seller_dashboard, seller_product_creation, seller_product_import"]
        Admin["Admin Control Center<br/>English-Only Ops<br/>/admin"]
    end

    SW["Service Worker (sw.js)<br/>Cache: seller-app-shell-v37<br/>Network-first JS/CSS · Cache-first Icons · Offline Fallback"]

    subgraph Server["Node.js / Express Server (server.js)"]
        Static["Static & Clean HTML Routes<br/>Security Headers · CSP · Compression · SEO"]
        PublicAPI["Public & Media APIs<br/>/health · /api/config/public · /api/custom-requests<br/>/api/media/config · /api/media/presign · /api/monitoring/client-error"]
        AdminAPI["Privileged Admin APIs (/api/admin/*)<br/>JWT Verification · Origin Check · Rate Limit<br/>supabase-server.js (SUPABASE_SECRET_KEY)"]
    end

    subgraph Supabase["Supabase Platform (PostgreSQL 15+)"]
        PostgREST["Data API (PostgREST)<br/>Auto-Expose: DISABLED<br/>Explicit GRANTs + Strict RLS"]
        Auth["Supabase Auth (GoTrue)<br/>Synthetic Phone Email · Google OAuth · Email OTP"]
        Realtime["Supabase Realtime (WebSockets)<br/>Publication: supabase_realtime (public.orders)"]
        Storage["Supabase Storage<br/>Bucket: listing-photos (Public Read, 5MB, Image MIME)"]
        PG[("PostgreSQL Database<br/>8 Tables · Triggers · Atomic RPCs")]
    end

    subgraph External["Optional Production Integrations"]
        Redis["Upstash Redis<br/>Distributed Rate Limits"]
        Sentry["Sentry / Alert Webhook<br/>5xx & Client Error Monitoring"]
        MediaCDN["S3 / Cloudflare R2 / Cloudinary<br/>Stateless Presigned Uploads"]
    end

    Buyer --> SW
    Seller --> SW
    Admin --> Static

    SW --> Static
    Buyer --> PublicAPI
    Seller --> PublicAPI
    Admin --> AdminAPI

    Buyer -- "Publishable Key + User JWT" --> PostgREST
    Seller -- "Publishable Key + User JWT" --> PostgREST
    Admin -- "Publishable Key + Admin JWT" --> PostgREST

    Buyer -- "Sign-in / OAuth" --> Auth
    Seller -- "Phone-Email / OAuth" --> Auth
    Admin -- "Google OAuth / OTP" --> Auth

    Buyer -. "Order Status Stream" .-> Realtime
    Seller -. "Live Order Queue" .-> Realtime

    Seller -- "Scoped Path: listings/{uid}/*" --> Storage
    Admin -- "Signed Upload / Cleanup" --> Storage

    PublicAPI -- "service_role (Custom Requests)" --> PostgREST
    AdminAPI -- "service_role (Bypass RLS + Audit)" --> PostgREST
    AdminAPI -- "JWT Verification / Auth Admin" --> Auth
    AdminAPI -- "Photo Cleanup" --> Storage

    PostgREST --> PG
    Realtime --> PG
    Auth --> PG

    Server -. "Optional" .-> Redis
    Server -. "Optional" .-> Sentry
    PublicAPI -. "Optional" .-> MediaCDN
```

---

## 3. Database Entity-Relationship Diagram

All 8 application tables live in the `public` schema and link back to Supabase Auth's `auth.users` identity table.

```mermaid
erDiagram
    AUTH_USERS {
        uuid id PK "Supabase Auth user UUID"
        text email "Real email or synthetic phone-login / buyer-login email"
        jsonb raw_app_meta_data "Server-controlled role metadata"
        jsonb raw_user_meta_data "Display name, phone"
    }

    ADMINS {
        uuid user_id PK, FK "REFERENCES auth.users(id) ON DELETE CASCADE"
        text email UK "Unique admin email"
        text role "CHECK: admin | super_admin"
        timestamptz created_at
    }

    BUYER_PROFILES {
        uuid id PK, FK "REFERENCES auth.users(id) ON DELETE CASCADE"
        text buyer_name "Length 2..120"
        text phone "Length 7..30"
        boolean is_suspended "Admin-only (007)"
        timestamptz created_at
        timestamptz updated_at
    }

    SELLER_PROFILES {
        uuid id PK, FK "REFERENCES auth.users(id) ON DELETE CASCADE"
        text seller_name "Private to owner/admin (hidden from anon)"
        text store_name "Public storefront name"
        text phone "Public WhatsApp / store contact"
        text governorate "القاهرة | الجيزة"
        text area "District / neighborhood"
        text address_details "Private (hidden from anon)"
        text address "Public display address"
        boolean track_inventory "Synced via sync_seller_track_inventory()"
        boolean is_verified "Admin-only; enables badge + auto-approve (007/008)"
        boolean is_suspended "Admin-only; blocks new listings (007)"
        timestamptz created_at
        timestamptz updated_at
    }

    LISTINGS {
        uuid id PK "gen_random_uuid()"
        uuid seller_id FK "REFERENCES auth.users(id) ON DELETE CASCADE"
        uuid seller_profile_id FK "REFERENCES seller_profiles(id) ON DELETE SET NULL"
        text external_key "Unique per (seller_id, external_key) for CSV upserts"
        text part_name "Length 1..200"
        text part_number "OEM / reference code"
        text make "Vehicle make"
        text model "Vehicle model"
        text year "Model year / range"
        text category "Parts category"
        text subcategory "Parts subcategory"
        numeric price "NUMERIC(12,2) >= 0"
        integer quantity "Total stock 0..100000"
        integer reserved_quantity "Locked by transition_order_status() RPC"
        boolean track_inventory
        jsonb photo_urls "JSON array, max 5 URLs"
        text status "pending | approved | rejected"
        boolean is_available
        text rejection_reason "Admin-only (007)"
        date last_verified_date
        timestamptz created_at
        timestamptz updated_at
    }

    ORDERS {
        uuid id PK "gen_random_uuid()"
        text order_number UK "Human-readable order code"
        uuid listing_id FK "REFERENCES listings(id) ON DELETE RESTRICT"
        uuid seller_id FK "REFERENCES auth.users(id) ON DELETE RESTRICT"
        uuid buyer_id FK "REFERENCES auth.users(id) ON DELETE RESTRICT"
        text part_name "Server-enforced snapshot (005)"
        numeric listing_price "Server-enforced snapshot (005)"
        integer quantity "1..10000"
        text buyer_name
        text buyer_contact
        text status "pending | accepted | declined | cancelled | delivered"
        boolean stock_reserved "True while accepted + tracked"
        timestamptz created_at
        timestamptz updated_at
    }

    CUSTOM_REQUESTS {
        uuid id PK "gen_random_uuid()"
        uuid user_id FK "Nullable; REFERENCES auth.users(id) ON DELETE SET NULL"
        text car_details "Vehicle make/model/year"
        text vin "Optional VIN"
        text part_description "Detailed part request"
        text whatsapp_phone "Validated E.164 / local digits"
        text requester_name "Optional contact name"
        text status "pending | contacted | fulfilled | closed"
        text source "e.g. home_page"
        text admin_notes "Internal ops notes (007)"
        timestamptz created_at
        timestamptz updated_at
    }

    PLATFORM_SETTINGS {
        integer id PK "Singleton CHECK (id = 1) (007)"
        boolean banner_enabled
        text banner_text_ar
        text banner_text_en
        boolean auto_approve_listings "Global listing auto-approve"
        boolean maintenance_mode
        jsonb trending_chips "JSON array, max 12 search chips"
        timestamptz updated_at
        uuid updated_by FK "REFERENCES auth.users(id) ON DELETE SET NULL"
    }

    ADMIN_AUDIT_LOGS {
        uuid id PK "gen_random_uuid() (007)"
        uuid admin_id FK "REFERENCES auth.users(id) ON DELETE SET NULL"
        text admin_email
        text action "e.g. seller.verify, listing.delete"
        text target_type "listing | seller | buyer | order | custom_request | team"
        text target_id "Stringified target identifier"
        jsonb details "Structured metadata payload"
        timestamptz created_at
    }

    AUTH_USERS ||--o| ADMINS : "grants admin role"
    AUTH_USERS ||--o| BUYER_PROFILES : "has buyer profile"
    AUTH_USERS ||--o| SELLER_PROFILES : "owns store profile"
    AUTH_USERS ||--o{ LISTINGS : "publishes (seller_id)"
    SELLER_PROFILES ||--o{ LISTINGS : "links store metadata (seller_profile_id)"
    LISTINGS ||--o{ ORDERS : "ordered via (listing_id)"
    AUTH_USERS ||--o{ ORDERS : "places as buyer (buyer_id)"
    AUTH_USERS ||--o{ ORDERS : "fulfills as seller (seller_id)"
    AUTH_USERS ||--o{ CUSTOM_REQUESTS : "optionally submits (user_id)"
    AUTH_USERS ||--o{ PLATFORM_SETTINGS : "last updated by (updated_by)"
    AUTH_USERS ||--o{ ADMIN_AUDIT_LOGS : "recorded by (admin_id)"
```

### Schema Indexes & Performance Notes

- **`public.listings`:** `idx_listings_public_browse (status, is_available, created_at DESC)`, partial index `idx_listings_public_approved_created (created_at DESC) WHERE status = 'approved' AND is_available = true` (004), `idx_listings_seller_status_created`, `idx_listings_seller_profile_id`, `idx_listings_make_model_year`, `idx_listings_category_subcategory`, `idx_listings_price`, `idx_listings_part_number`, `idx_listings_created_at`, and unique partial index `idx_listings_seller_external_key (seller_id, external_key) WHERE external_key IS NOT NULL` (enables idempotent CSV bulk upserts).
- **`public.orders`:** `idx_orders_seller_created`, `idx_orders_buyer_created`, `idx_orders_listing_id`, `idx_orders_status`.
- **`public.seller_profiles`:** `idx_seller_profiles_gov_area (governorate, area)`.
- **`public.custom_requests`:** `idx_custom_requests_status_created`, `idx_custom_requests_user_id`.
- **`public.admin_audit_logs`:** `idx_admin_audit_logs_created_at`, `idx_admin_audit_logs_action`, `idx_admin_audit_logs_target_type`.
- **RLS Optimization (004):** All `auth.uid()` and `public.is_admin()` checks in RLS policies are wrapped in `(SELECT ...)` subqueries so PostgreSQL caches them as single-evaluation InitPlans instead of executing per row.

---

## 4. Order & Inventory Lifecycle (Atomic RPC + Realtime)

Direct `UPDATE` on `public.orders` was revoked from `authenticated` in migration `004`. Every status change MUST pass through `public.transition_order_status(p_order_id UUID, p_new_status TEXT)`, which acquires `FOR UPDATE` row locks on both `orders` and `listings` to guarantee race-free inventory accounting, then lets PostgreSQL's `supabase_realtime` publication broadcast the committed row to connected buyers and sellers.

```mermaid
sequenceDiagram
    autonumber
    actor Buyer as Buyer Browser (/product_info_page)
    participant PG as PostgREST + PostgreSQL
    participant Trigger as Order Snapshot Trigger (005)
    participant RPC as transition_order_status() RPC
    participant RT as Supabase Realtime (WebSocket)
    actor Seller as Seller Dashboard (/seller_dashboard)
    actor Admin as Admin Portal (/admin)

    Note over Buyer,PG: Phase 1 — Order Creation (Server-Authoritative Snapshot)
    Buyer->>PG: INSERT INTO public.orders (listing_id, quantity, buyer_name, buyer_contact)
    PG->>Trigger: BEFORE INSERT enforce_order_snapshot_integrity()
    Trigger->>PG: Verify listing is approved & is_available = true
    Trigger-->>PG: Overwrite buyer_id=auth.uid(), seller_id, listing_price, part metadata and force status='pending', stock_reserved=false
    PG-->>Buyer: 201 Created (order row)
    PG-->>RT: WAL event: INSERT on public.orders
    RT-->>Seller: Live notification + badge increment (order-notifications.js)

    Note over Seller,RPC: Phase 2 — Seller Accepts Order (Atomic Stock Reservation)
    Seller->>RPC: rpc('transition_order_status', { p_order_id, p_new_status: 'accepted' })
    RPC->>PG: SELECT * FROM orders WHERE id = p_order_id FOR UPDATE
    RPC->>PG: Verify seller_id = auth.uid() OR is_admin()
    RPC->>PG: SELECT * FROM listings WHERE id = order.listing_id FOR UPDATE
    RPC->>PG: Check available = (quantity - reserved_quantity) >= order.quantity
    RPC->>PG: Set transaction-local GUC souq.allow_reserved_qty_update
    RPC->>PG: UPDATE listings SET reserved_quantity += order.qty, is_available = (remaining > 0)
    RPC->>PG: UPDATE orders SET status='accepted', stock_reserved=true
    RPC-->>Seller: JSONB { order, remainingQuantity, remainingReserved, remainingAvailable, stockTracked }
    PG-->>RT: WAL event: UPDATE on public.orders
    RT-->>Buyer: Live order status updates to "Accepted"

    Note over Seller,Admin: Phase 3 — Completion or Cancellation (Seller or Admin Override)
    alt Delivered (accepted to delivered)
        Seller->>RPC: rpc('transition_order_status', { p_order_id, p_new_status: 'delivered' })
        RPC->>PG: Lock order + listing FOR UPDATE
        RPC->>PG: Decrement BOTH quantity & reserved_quantity and set stock_reserved=false
        PG-->>RT: Broadcast status='delivered' to Buyer & Seller
    else Cancelled after Acceptance (accepted to cancelled)
        Admin->>RPC: rpc('transition_order_status', { p_order_id, p_new_status: 'cancelled' })
        RPC->>PG: Lock order + listing FOR UPDATE
        RPC->>PG: Release reserved_quantity and restore is_available if approved & stock > 0
        PG-->>RT: Broadcast status='cancelled' to Buyer & Seller
    else Declined while Pending (pending to declined)
        Seller->>RPC: rpc('transition_order_status', { p_order_id, p_new_status: 'declined' })
        RPC->>PG: Lock order FOR UPDATE and set status='declined' (zero stock mutation)
        PG-->>RT: Broadcast status='declined' to Buyer
    end
```

---

## 5. Critical Architectural Guardrails

These four rules represent the highest-leverage invariants in the codebase. Violating any of them will silently break production or introduce a security regression.

### Guardrail 1: Data API "Automatically expose new tables" is DISABLED

In this Supabase project, the Data API setting **"Automatically expose new tables"** is intentionally turned **OFF**. PostgREST will return `42501 permission denied for table ...` (even for `service_role`!) unless every new table, column, sequence, or RPC has explicit SQL `GRANT` statements and a schema cache reload.

**Mandatory SQL template for every new table or RPC:**

```sql
-- 1. Enable Row Level Security immediately
ALTER TABLE public.my_new_table ENABLE ROW LEVEL SECURITY;

-- 2. Grant explicit privileges per role (principle of least privilege)
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT ON TABLE public.my_new_table TO anon; -- only if publicly readable
GRANT SELECT, INSERT, UPDATE ON TABLE public.my_new_table TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.my_new_table TO service_role;

-- 3. For RPCs:
GRANT EXECUTE ON FUNCTION public.my_new_rpc(...) TO authenticated, service_role;

-- 4. Force PostgREST to reload its schema cache immediately
NOTIFY pgrst, 'reload schema';
```

> **Note on column-level `anon` grants:** Migration `006` revoked table-wide `SELECT` on `public.seller_profiles` from `anon` and granted column-level `SELECT (id, store_name, phone, governorate, area, address, track_inventory)` — later extended with `GRANT SELECT (is_verified)` in `007`/`008`. Whenever you add a new public storefront column to `seller_profiles`, you must explicitly `GRANT SELECT (<column>) ON TABLE public.seller_profiles TO anon;` without re-exposing private columns (`seller_name`, `address_details`).

### Guardrail 2: Strictly Unique Sequential Migration Prefixes

Supabase records applied migrations in `supabase_migrations.schema_migrations` keyed by the leading numeric version token. Two files sharing a prefix (e.g. two `007_*.sql` files) will fail with a `schema_migrations_pkey` primary-key violation.

**Current applied migration sequence (`supabase/migrations/`):**

| Prefix | File | Summary |
| :---: | :--- | :--- |
| `001` | `001_initial_schema.sql` | 6 core tables, indexes, triggers, `transition_order_status` RPC, `sync_seller_track_inventory` RPC, `listing-photos` bucket, Realtime publication. |
| `002` | `002_seller_self_confirm.sql` | Allows sellers to confirm/unconfirm own non-rejected listings. |
| `003` | `003_update_synthetic_email_domains.sql` | Migrated synthetic domains from `.invalid` to `.souqalasli.com`. |
| `004` | `004_performance_and_security_hardening.sql` | Revoked direct `UPDATE` on `orders`, InitPlan RLS optimization, partial browse index, `get_available_vehicle_options()` RPC. |
| `005` | `005_security_audit_hardening.sql` | Authoritative `enforce_order_snapshot_integrity()` trigger on `orders`; hardened role helpers. |
| `006` | `006_prelaunch_security_hardening.sql` | Blocked rejected-listing bypass, locked `reserved_quantity`, scoped `seller_profiles` public reads, revoked `anon` direct `INSERT` on `custom_requests`. |
| `007` | `007_admin_control_center.sql` | Added `platform_settings` (singleton `id=1`), `admin_audit_logs`, `is_verified`/`is_suspended`/`rejection_reason`/`admin_notes`, profile flag guards. |
| `008` | `008_verified_seller_auto_approve.sql` | Verified seller auto-approve, `submit_public_custom_request()` rate-limited RPC, explicit `service_role` table/function grants. |

**Rule:** The next migration file MUST start with **`009_`** (e.g., `009_fix_reserved_qty_guc_and_search.sql`) and be written idempotently (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP POLICY IF EXISTS`).

### Guardrail 3: Authentication Architecture & Role Helper Functions

Souq Al-Asli supports three login modalities over a single Supabase Auth user pool:

1. **Phone-Mapped Synthetic Email + Password (Buyers & Sellers):**
   - Egyptian mobile numbers are normalized to digits and mapped to synthetic emails so users sign in with phone + password without SMS gateway costs:
     - **Sellers:** `<phone>@phone-login.souqalasli.com`
     - **Buyers:** `<phone>@buyer-login.souqalasli.com`
   - **Critical Dashboard Setting:** **Confirm Email MUST remain DISABLED** under *Supabase Dashboard → Authentication → Providers → Email* so Supabase never attempts to send confirmation links to non-routable synthetic addresses.
2. **Google OAuth (Sellers, Buyers, Admins):**
   - Browser opens an OAuth flow redirecting to `/auth/callback`.
   - `server.js` renders a minimal HTML bridge (`renderOAuthCallbackHtml()`) that verifies `window.opener`, posts `{ type: 'SUPABASE_OAUTH_CALLBACK', hash, search }` strictly to `window.location.origin`, and closes the popup (or redirects to `/login` if opened full-page).
3. **Admin Access (Google OAuth or Email OTP):**
   - `POST /api/admin/auth/send-otp` verifies the caller's email exists in `public.admins` (or matches the super-admin bootstrap email) before triggering a Supabase OTP, preventing email enumeration and unauthorized OTP spam.
   - `GET /api/admin/me` verifies the Bearer JWT via `verifySupabaseAccessToken()` (with a bounded 500-entry, 30s TTL LRU cache clamped to JWT `exp`).

**Authoritative PostgreSQL Role Helpers (Hardened in `005`–`007`):**
- `public.is_admin()`: Requires `auth.uid() IS NOT NULL`, `is_anonymous = false`, and either `public.admins` row match or primary super-admin email.
- `public.is_buyer_user()`: Requires non-anonymous session AND (`email LIKE '%@buyer-login.souqalasli.com'` OR `app_metadata.account_type = 'buyer'` OR row exists in `public.buyer_profiles`). **Never trusts client-editable `user_metadata`** (removed in `006`). Buyers also cannot self-delete their `buyer_profiles` row (policy `buyer_profiles_delete_admin_only`) to prevent role escalation into seller privileges.
- `public.is_seller_user()`: Non-anonymous authenticated user where `NOT public.is_buyer_user()`.

### Guardrail 4: Secret Isolation, RLS & Moderation Triggers

- **Key Isolation:**
  - `SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_...`) is browser-safe and served via `GET /api/config/public` to `src/lib/supabase.js`.
  - `SUPABASE_SECRET_KEY` (`sb_secret_...`) is read **exclusively** inside `src/lib/supabase-server.js` via `process.env.SUPABASE_SECRET_KEY`. `server.js` explicitly returns HTTP `404` for `/src/lib/supabase-server.js`, `/server.js`, `/supabase/*`, `/test/*`, and `.sql`/`.md`/`.json` files.
- **Origin & CSRF Defense:** State-changing `/api/*` endpoints pass through `enforceAllowedOrigin()` (checking `Origin`, `Referer`, and reverse-proxy `Sec-Fetch-Site: same-origin`) plus tiered rate limiters (`express-rate-limit` backed by Upstash Redis when configured).
- **Database Moderation Guards:**
  - `trg_listings_moderation_guard` (`enforce_listing_moderation_rules()`): Automatically sets `seller_profile_id`, rejects inserts from suspended sellers (`seller_profiles.is_suspended = true`), auto-approves inserts when `seller_profiles.is_verified = true` OR `platform_settings.auto_approve_listings = true` (otherwise forces `status = 'pending'`), locks `reserved_quantity` outside `transition_order_status()`, protects `rejection_reason`, and blocks sellers from overriding admin-rejected listings (`OLD.status = 'rejected'`).
  - `trg_seller_profiles_admin_fields` & `trg_buyer_profiles_admin_fields`: Silently force/preserve `is_verified` and `is_suspended` for all non-admin callers so merchants cannot self-verify or self-unsuspend.
  - **Custom Requests Anti-Spam:** `anon` direct `INSERT` on `public.custom_requests` is revoked (`006`). Storefront visitors submit through `POST /api/custom-requests` (Express rate-limited, server-side `service_role` insert) with automatic fallback to `public.submit_public_custom_request()` RPC (DB-enforced max 5 submissions / 15 min per WhatsApp phone).

---

## 6. Express API & Codebase Map

### HTTP API Surface (`server.js`)

| Method & Path | Auth / Role | Rate Limit Tier | Responsibility |
| :--- | :--- | :--- | :--- |
| `GET /health`, `/healthz` | Public | None | Liveness probe + media/rate-limit/monitoring readiness metadata. |
| `GET /api/config/public` | Public | Public | Returns `{ supabaseUrl, supabasePublishableKey }` (never secret key). |
| `GET /api/media/config` | Public | Public | Active media upload provider (`supabase`, `s3`, `cloudinary`) & limits. |
| `POST /api/media/presign` | Authenticated Seller/Admin JWT | Authenticated | Signs stateless upload URL for S3/R2 or Cloudinary. |
| `POST /api/monitoring/client-error` | Public (origin-checked) | Monitoring | Forwards sanitized browser runtime errors to structured logs / Sentry. |
| `POST /api/custom-requests` | Public (origin-checked) | Public Write | Validates & inserts special part sourcing requests via `service_role` (or RPC fallback). |
| `POST /api/admin/auth/send-otp` | Admin Email Check | Strict Auth | Sends Supabase Email OTP only if email is an authorized admin. |
| `GET /api/admin/me` | Admin JWT | Admin | Returns `{ isAdmin, role, email, userId }` for `/admin` session bootstrap. |
| `GET /api/admin/users` | Admin JWT | Admin | Returns merged Auth + `seller_profiles` + `buyer_profiles` directory with listing/order stats. |
| `POST /api/admin/users/:userId/suspend` | Admin JWT | Admin | Toggles `is_suspended` on seller/buyer profile + logs to `admin_audit_logs`. |
| `POST /api/admin/sellers/:sellerId/verify` | Admin JWT | Admin | Toggles `seller_profiles.is_verified` (badge + auto-approve) + audit log. |
| `POST /api/admin/team` | Super Admin JWT | Admin | Grants/revokes `public.admins` membership + audit log. |
| `POST /api/admin/listings` | Super Admin JWT | Admin | Creates a single listing on behalf of any selected seller (`service_role`). |
| `POST /api/admin/listings/bulk` | Super Admin JWT | Admin | Bulk upserts CSV listings on behalf of a selected seller (`service_role`). |
| `DELETE /api/admin/listings/:listingId` | Admin JWT | Admin | Deletes listing and purges associated `listing-photos` objects + audit log. |
| `GET /architecture` | Public (`noindex`) | Static | Serves interactive `docs/architecture.html` with route-scoped Mermaid CSP. |

### Key Frontend & Shared Modules

- `supabase-client.js` — Main browser data/auth/realtime/storage facade used across storefront, seller, and admin pages.
- `src/lib/supabase.js` — Browser-safe Supabase client bootstrap (`/api/config/public` + local `/vendor/supabase.js` UMD loader with SRI CDN fallback).
- `src/lib/supabase-server.js` — Server-only admin client (`SUPABASE_SECRET_KEY`) and JWT verification cache.
- `src/lib/vehicle-catalog.js`, `src/lib/vehicle-combobox.js`, `src/data/egypt-vehicles.json` — Egyptian vehicle make/model/year dataset and accessible combobox.
- `parts-search.js`, `parts-search-ui.js`, `search-bar-enhanced.js` — Bilingual search normalization, Arabic diacritic folding, and filter state.
- `csv-import.js`, `bulk-inventory-actions.js` — RFC-4180 CSV parser, row validator, and batch upsert helpers.
- `order-date.js`, `order-number.js`, `order-pagination.js`, `order-notifications.js` — Order formatting, pagination (`10`/page), and browser notifications.
- `seller-locale.js`, `locales/en.json` — Arabic/English translation engine and RTL/LTR direction management.
- `html-utils.js`, `limits-and-guards.js`, `network-guards.js`, `client-cache.js` — XSS escaping (`escapeHtml`), timeout/retry guards, and client TTL cache.

---

## 7. Prioritized CTO Engineering Roadmap

### P0 — Immediate Stability & Hardening (Week 1)

1. **Reconcile `souq.allow_reserved_qty_update` GUC mismatch in Migration `009`:**
   - *Finding:* Migration `006` sets `set_config('souq.allow_reserved_qty_update', 'true', true)` inside `transition_order_status()`, whereas migration `008`'s rewritten `enforce_listing_moderation_rules()` checks `current_setting('souq.allow_reserved_qty_update', true) IS DISTINCT FROM '1'` and omits the `auth.role() = 'service_role'` bypass and `NEW.seller_id IS DISTINCT FROM OLD.seller_id` check.
   - *Action:* Ship `009_reconcile_listing_moderation_trigger.sql` accepting both `'true'` and `'1'`, restoring the `service_role` early return and `seller_id` immutability guard, and adding `NOTIFY pgrst, 'reload schema';`.
2. **Externalize Super-Admin Bootstrap Email & Remove Client Fallback Keys:**
   - Move hardcoded super-admin email checks to a `SUPER_ADMIN_EMAILS` env var (for server) and `public.admins` table membership (for SQL/RLS).
   - Remove hardcoded `DEFAULT_SUPABASE_URL` / `DEFAULT_SUPABASE_PUBLISHABLE_KEY` fallbacks once all environments inject env vars reliably.

### P1 — Production Scale & Observability (Weeks 2–4)

3. **Enable Distributed Rate Limiting & Error Monitoring:**
   - Provision Upstash Redis (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) so rate limits hold across horizontally scaled Cloud Run instances, and wire `SENTRY_DSN` for real-time 5xx and client error alerting.
4. **Database Search Indexing (`pg_trgm` / Arabic Full-Text Search):**
   - Add GIN trigram indexes on `listings (part_name, part_number, make, model)` and move catalog filtering/pagination from client-side slices to a server-paginated PostgreSQL RPC as inventory scales past 10k listings.
5. **CI/CD Quality Gates:**
   - Add GitHub Actions running `npm run build`, `npm test`, secret scanning, and automated Playwright E2E smoke tests (buyer checkout, verified seller auto-approve, admin moderation) on every PR.

### P2 — Platform Evolution (Quarter 2)

6. **Automated Order & Sourcing Notifications:**
   - Trigger WhatsApp Business API / SMS alerts via Supabase Database Webhooks or Edge Functions when a buyer places an order, a seller accepts/delivers it, or a custom part request is submitted.
7. **Type Safety & Asset Fingerprinting:**
   - Introduce JSDoc `checkJs` / TypeScript (`tsc --noEmit`) across `server.js` and shared modules, plus content-hashed static assets to unlock long-lived immutable browser caching without manual `sw.js` cache-name bumps.
