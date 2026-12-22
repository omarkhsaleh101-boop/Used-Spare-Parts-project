# Souq Al-Asli (سوق الأصلي) — Architecture & Engineer Handoff Guide

> **Audience:** Incoming Software Engineers & Technical Leads  
> **Companion Visual Tool:** Start the server (`npm run dev`) and open **`/architecture`** (`docs/architecture.html`) for zoomable Mermaid diagrams and an interactive reference view.

---

## 1. High-Level Architecture & Request Flow

Souq Al-Asli is a **bilingual (Arabic RTL default / English LTR) Egyptian automotive spare parts marketplace** built on a deliberately lean, zero-bundler architecture: a single stateless Node.js/Express application (`server.js`) serving multi-page HTML documents (`*/code.html`) and native ES modules, backed by Supabase (PostgreSQL 15+, Auth, Realtime, Storage) and server-side proxies for privileged operations and Gemini Vision AI.

### System Topology

```mermaid
flowchart TD
    subgraph Clients["Browser Clients (Desktop & Mobile)"]
        Buyer["Buyer Storefront (AR RTL / EN LTR)<br/>home_page, listing_page, product_info_page, visual_finder, sellers_page, seller_profile, buyer_account"]
        Seller["Seller Workspace (AR RTL / EN LTR)<br/>seller_dashboard, seller_account, seller_product_creation, seller_product_import"]
        Admin["Admin Control Center (EN LTR Only)<br/>/admin"]
    end

    SW["Service Worker (sw.js)<br/>Cache: seller-app-shell-v94<br/>Network-first JS/CSS/Diagrams · Cache-first Icons · Offline Fallback"]

    subgraph Server["Node.js / Express Server (server.js)"]
        Pages["Clean HTML & Static Allowlist Routes<br/>CSP · Security Headers · Compression · SEO · /diagrams/*"]
        PublicAPI["Public, Buyer & Seller APIs<br/>/api/config/public · /api/orders/request · /api/leads<br/>/api/custom-requests · /api/sellers/* · /api/ratings/*<br/>/api/import/* · /api/scan-handwritten-sheet · /api/media/*"]
        AdminAPI["Privileged Admin APIs (/api/admin/*)<br/>Bearer JWT Check · Origin Guard · Tiered Rate Limits<br/>supabase-server.js (SUPABASE_SECRET_KEY)"]
    end

    subgraph Supabase["Supabase Platform (PostgreSQL 15+)"]
        PostgREST["PostgREST Data API<br/>Auto-Expose: DISABLED<br/>Explicit GRANTs + Strict RLS"]
        Auth["Supabase Auth (GoTrue)<br/>Synthetic Phone Email · Google OAuth · Admin OTP"]
        Realtime["Supabase Realtime (WebSockets)<br/>Publication: supabase_realtime (public.orders)"]
        Storage["Supabase Storage<br/>Bucket: listing-photos (Public Read, 5MB)"]
        PG[("PostgreSQL Database<br/>11 Tables · Triggers · Atomic RPCs")]
    end

    subgraph External["External / Optional Services"]
        Gemini["Google Gemini Vision (@google/genai)<br/>Handwritten Sheet Extraction"]
        Maps["Google Maps Platform<br/>Seller Directory Map & Geocoding"]
        Redis["Upstash Redis (Optional)<br/>Distributed Rate Limits"]
        Sentry["Sentry (Optional)<br/>Server & Client Error Monitoring"]
        MediaCDN["S3 / R2 / Cloudinary (Optional)<br/>Stateless Presigned Uploads"]
    end

    Buyer --> SW
    Seller --> SW
    Admin --> Pages

    SW --> Pages
    Buyer --> PublicAPI
    Seller --> PublicAPI
    Admin --> AdminAPI

    Buyer -- "Publishable Key + Optional User JWT" --> PostgREST
    Seller -- "Publishable Key + Seller JWT" --> PostgREST
    Admin -- "Publishable Key + Admin JWT" --> PostgREST

    Buyer -- "Sign-in / OAuth" --> Auth
    Seller -- "Phone-Email / OAuth" --> Auth
    Admin -- "Google OAuth / OTP" --> Auth

    Buyer -. "Order Status Stream" .-> Realtime
    Seller -. "Live Order Queue" .-> Realtime

    Seller -- "Scoped Path: listings/{uid}/*" --> Storage
    PublicAPI -- "service_role (Guest Orders, Leads, Requests, Ratings)" --> PostgREST
    AdminAPI -- "service_role (Bypass RLS + Audit Logs)" --> PostgREST
    AdminAPI -- "JWT Verification / Auth Admin" --> Auth
    AdminAPI -- "Storage Cleanup" --> Storage

    PublicAPI -- "GEMINI_API_KEY" --> Gemini
    PublicAPI -. "Optional" .-> Maps
    PublicAPI -. "Optional" .-> MediaCDN
    Server -. "Optional" .-> Redis
    Server -. "Optional" .-> Sentry

    PostgREST --> PG
    Realtime --> PG
    Auth --> PG
```

### Multi-Page Routing & Static Asset Serving (`server.js`)

`server.js` does **not** expose the project root via generic `express.static`. Instead, it registers explicit allowlisted routes and returns `404` for sensitive server modules (`/server.js`, `/src/lib/supabase-server.js`, `/src/lib/gemini-handwritten-server.js`, `/supabase/*`, `/test/*`, `.sql`, `.md`, `.env*`):

| Route(s) | Served File | Audience |
| :--- | :--- | :--- |
| `/`, `/index.html`, `/home`, `/home_page` | `home_page/code.html` | Public storefront landing page |
| `/listing`, `/listing_page`, `/parts` | `listing_page/code.html` | Marketplace search & filtered browse |
| `/product`, `/product_info_page` | `product_info_page/code.html` | Part detail, alternatives, leads & order modal |
| `/explorer`, `/visual_finder` | `visual_finder/code.html` | Interactive 2D Visual Car Explorer |
| `/sellers`, `/sellers_page` | `sellers_page/code.html` | Verified seller directory + Google Map |
| `/seller_profile`, `/merchant` | `seller_profile/code.html` | Public merchant storefront & reviews |
| `/account_access` | `account_access/code.html` | Unified buyer/seller login & registration |
| `/login` | `login/code.html` | Seller login/signup page |
| `/auth/callback` | Dynamic OAuth bridge HTML | Google OAuth popup/redirect handoff |
| `/buyer_account` | `buyer_account/code.html` | Buyer profile, orders & guest-order claiming |
| `/seller`, `/seller_dashboard`, `/seller_orders`, `/seller_products` | `seller_dashboard/code.html` | Seller orders, inventory, ROI & warranty settings |
| `/seller_account` | `seller_account/code.html` | Seller store details, specialties & map pin |
| `/seller_product_creation`, `/seller/create` | `seller_product_creation/code.html` | Single listing creation + camera + AI sheet scanner |
| `/seller_product_import`, `/seller/import` | `seller_product_import/code.html` | Bulk CSV/XLSX import & template download |
| `/admin` | `admin/code.html` | English-only Admin Control Center (`noindex`) |
| `/architecture` | `docs/architecture.html` | Interactive internal architecture viewer (`noindex`) |
| `/diagrams/:filename` | `public/diagrams/<filename>` | Allowlisted 11 built-in `.jpg` explorer plates |
| `/assets/part-placeholders/:slug.svg` | Generated SVG via `part-placeholder-svgs.js` | Category fallback thumbnails |

### Browser-to-Supabase vs. Express Proxy Boundary

- **Direct Browser → Supabase PostgREST (`supabase-client.js` + `src/shared/lib/supabase.js`):**
  - Public catalog reads (`listings`, public `seller_profiles` columns, `platform_settings`), authenticated seller inventory CRUD, buyer/seller profile reads/updates, Realtime subscriptions on `public.orders`, and atomic `transition_order_status()` / `sync_seller_track_inventory()` RPC calls.
  - Browser initializes Supabase using `{ supabaseUrl, supabasePublishableKey }` fetched from `GET /api/config/public` and loads the UMD bundle from `/vendor/supabase.js` (with an SRI-pinned jsDelivr fallback).
- **Browser → Express `/api/*` (`server.js` + `src/lib/supabase-server.js`):**
  - Used whenever `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY`, server-side rate limiting, XLSX parsing, or cross-table admin authority is required:
    - Guest orders (`POST /api/orders/request`), silent lead tracking (`POST /api/leads`), buyer order claiming (`POST /api/buyer/claim-guest-orders`, `GET /api/buyer/orders`), seller ROI (`GET /api/seller/roi-stats`), custom sourcing requests (`POST /api/custom-requests`), ratings (`POST /api/ratings/*`), seller warranty settings (`/api/seller/warranty-settings*`), seller directory & map locations (`/api/sellers*`), XLSX template & parsing (`/api/import-template.xlsx`, `/api/import/parse-xlsx`), AI handwritten scanner (`POST /api/scan-handwritten-sheet`), media presigning (`POST /api/media/presign`), and all `/api/admin/*` endpoints.
  - All state-changing `/api/*` routes enforce `enforceAllowedOrigin()` (checking `Origin`, `Referer`, and `Sec-Fetch-Site: same-origin`), JSON body limits, and tiered `express-rate-limit` middleware (backed by Upstash Redis when configured).

---

## 2. Core Domain Systems

### 2.1 2-Level Spare Parts Taxonomy & Position System (`product-categories.js`)

The marketplace uses a flat, strictly typed **2-level catalog** (no legacy 3-level `parent_group` hierarchy) serving as the single source of truth for search, listing creation, bulk import, Visual Car Explorer, and printable checklists:

- **Structure:** **10 Main Categories** → **107 Sub-parts** (`100` core spare parts + `7` consumables).
  1. `engine_transmission_drivetrain` (`محرك وفتيس ونقل حركة` / Engine, Transmission & Drivetrain)
  2. `suspension_steering` (`عفشة ودركسيون` / Suspension & Steering)
  3. `brakes` (`فرامل` / Brakes)
  4. `cooling_system` (`دورة مياه وتبريد` / Cooling System)
  5. `air_conditioning` (`تكييف` / Air Conditioning)
  6. `electrical_controls` (`كهرباء وكنترولات` / Electrical & Control Units)
  7. `body_exterior` (`صاج وأجزاء خارجية` / Body & Exterior)
  8. `lights_mirrors` (`فوانيس ومرايات` / Lights & Mirrors)
  9. `interior_cabin` (`صالون وداخلية` / Interior & Cabin)
  10. `fuel_filters` (`دورة وقود وفلاتر` / Fuel System & Filters)
- **Position System (`POSITION_TYPES` & `listings.position` column in migration `019`):**
  - Every sub-part declares a `position_type`:
    - `none` — Non-directional part (e.g. alternator, radiator, engine block).
    - `4_corners` — Supports `front_right`, `front_left`, `rear_right`, `rear_left`, `front_pair`, `rear_pair`, `full_set`.
    - `front_rear` — Supports `front`, `rear`, `pair`.
    - `left_right` — Supports `right`, `left`, `pair`.
- **Consumables Toggle (`is_consumable` & `SHOW_CONSUMABLES`):**
  - 7 wear items (`timing_belt`, `brake_pads`, `spark_plugs`, `car_battery`, `oil_filter`, `air_filter`, `fuel_filter`) are tagged `is_consumable: true`.
  - Flipping `SHOW_CONSUMABLES` (currently `true`) automatically shows or hides these items across dropdowns, search, Visual Car Explorer pins, and the printable onboarding checklist without duplicating part lists.
- **Search Aliases & Smart Set-Matching:**
  - Each sub-part carries Egyptian colloquial Arabic and English `search_aliases` (e.g., `مقص`, `كوبلن`, `اسكترا`, `دينامو`, `سلف`, `طلمبة ميه`) consumed by `parts-search.js` and `src/features/listings/nested-vehicle-search.js`.
  - `getCompatibleSetPositions()` enables **smart set-matching**: when a buyer searches for `front_left` shock absorber, listings for `front_pair` or `full_set` also match (ranked after exact side matches).
- **Vehicle Catalog (`src/data/egypt-vehicles.json` + `src/features/listings/vehicle-catalog.js`):**
  - Covers **61 makes**, **573 models**, and model years **1980–2027** with Arabic/English normalization and fuzzy search (`src/features/listings/vehicle-combobox.js`).
- **Engine Displacement (`سعة المحرك / CC` — `src/data/engineDisplacements.js` & `listings.engine_cc` in migration `021`):**
  - Centralizes 25 canonical Egyptian-market CC codes (`all`, `800`–`3000+`, Turbo variants `1000T`–`2000T`, `hybrid`, `ev`), maps 100% of the 573 models via `getEngineCCOptionsForModel()` (with a `"عرض كل سعات المحرك..."` escape hatch), and normalizes Arabic-Indic numerals, liter decimals (`1.6L`, `1.5T`, `1.4 TSI`), and Egyptian shorthand via `normalizeEngineCC()`.
  - **Smart Fitment Filter Rule:** Filtering by a specific CC (e.g., `1600`) includes listings matching `'1600'`, `'all'`, or legacy `null`/empty `engine_cc` (100% backward-compatible), excludes conflicting specific CCs (`1300`, `1600T`, `2000`), and strictly ranks exact CC matches ahead of universal `'all'`/`null` listings. Integrated across Home/Listing search (including free-text CC auto-intent), Interactive Visual Car Explorer, Product Cards/PDP, Order Modal & WhatsApp leads, Seller Add/Edit forms, Bulk CSV/XLSX import, Gemini Handwritten Vision Scanner, Admin Shipping Monitor, and the 2-page Printable Onboarding Checklist.

### 2.2 Interactive Visual Car Explorer (`/explorer`)

Replaced the retired 3D explorer with a fast, technical-manual **2D SVG cutaway diagram explorer** (`visual_finder/code.html`, `visual-finder-ui.js`, `src/lib/visual-diagrams.js`, `src/data/visualDiagrams.js`):

- **11 Built-in `16:9` Static Cutaway Plates (`public/diagrams/`):**
  - Level 1 overview plate: `full-car.jpg` (maps all 10 categories, including multi-component hit zones like driveshaft `عمود كردان` and rear differential `دفرنسيل وكارونة` routing to `engine_transmission_drivetrain`).
  - Level 2 subsystem plates (all 10 categories covered): `engine.jpg`, `suspension.jpg`, `brakes.jpg`, `cooling.jpg`, `ac.jpg`, `electrical.jpg`, `body.jpg`, `lights.jpg`, `interior.jpg`, `fuel.jpg`.
- **SVG `hitZones` Polygons & Two-Way Hover Sync:**
  - Every diagram overlays a `viewBox="0 0 100 100"` SVG layer containing clickable `<polygon>` `hitZones` sorted by `hitLayer` (`1` exterior body → `2` cabin/underlayer → `3` mechanical/foreground) so overlapping components always click accurately.
  - Hovering any polygon, steel-blue pinpoint dot (`#2B6CB0`), or margin label box highlights all three together, dims unrelated labels, and displays a floating bilingual sub-component badge when a zone defines `subLabel`.
  - Mobile uses compact numbered pin badges with inverse zoom counter-scaling (`--vpf-dot-scale`), native pinch-to-zoom, and double-tap zoom.
- **Live Catalog, Vehicle & Stock Binding:**
  - Pin labels resolve dynamically from `product-categories.js` (never duplicated), respect `SHOW_CONSUMABLES`, sync live approved listing counts against the active Make/Model/Year filter, and open the Level 3 **Part Action Drawer** with Position Selector and live `renderMarketplaceProductCard()` cards.
  - Clicking the landing-page interactive car strip without a selected vehicle passes `?promptVehicle=1`, auto-opening and highlighting the vehicle selector bar.
- **How to Adjust Coordinates or Add a New Category Diagram:**
  1. Place the `16:9` `.jpg` plate in `public/diagrams/`.
  2. Add its filename to `ALLOWED_DIAGRAM_FILES` in `server.js` and `STATIC_CACHE_PATHS` in `sw.js` (and bump `CACHE_NAME`).
  3. Add or update its pin `(pinX, pinY, labelX, labelY)`, `hitLayer`, and `hitZones` polygon coordinates (`0–100` percentage space) in `RAW_BUILTIN_DIAGRAMS` inside `src/data/visualDiagrams.js`.
  4. Run `node --test test/visual-part-finder.test.js` — `validateBuiltInDiagramsAgainstCatalog()` verifies 100% catalog ID integrity and asset availability automatically.

### 2.3 Handwritten Paper Vision Scanner (`POST /api/scan-handwritten-sheet`)

Allows sellers and admins to photograph handwritten Arabic/English workshop papers or stock lists and convert them into structured listings or sales orders (`handwritten-sheet-ui.js`, `src/lib/handwritten-sheet-scanner.js`, `src/lib/gemini-handwritten-server.js`):

- **Client-Side Pipeline (`handwritten-sheet-ui.js`):**
  - Captures or uploads a sheet photo, compresses and resizes it on an offscreen `<canvas>` before base64 submission to stay well within payload limits, and lets the user choose between **`inventory`** mode and **`sales_order`** mode.
- **Server-Side Gemini Vision Extraction (`src/lib/gemini-handwritten-server.js`):**
  - Authenticates the Seller or Admin Bearer JWT, enforces rate limits, and calls `@google/genai` using `GEMINI_API_KEY` (server-side only) with strict JSON response schemas (`buildHandwrittenScanResponseSchema()`), per-attempt timeouts (`25s`), retry budget (`38s`), and automatic fallback model handling on transient 429/5xx errors.
- **Domain Normalization & Financial Reconciliation (`src/lib/handwritten-sheet-scanner.js`):**
  - Converts Arabic-Indic digits (`٠١٢٣٤٥٦٧٨٩`) and Egyptian shorthand into canonical numbers.
  - Distinguishes **unit price vs. line total**, handles **bundle pricing** (multiple items grouped under one lump sum), reconciles **discounts, deposits (عربون), remaining balances, and line/order notes**, and maps extracted part names onto canonical 2-level categories, sub-parts, and `position` values.
- **Human-in-the-Loop Review:**
  - Extracted items render in an editable review modal flagging uncertain fields and math mismatches so the merchant confirms or adjusts every row before committing to Supabase.

### 2.4 Bulk Import (CSV / XLSX) & Printable Onboarding Checklist

- **CSV & Excel Bulk Import (`csv-import.js`, `src/lib/import-workbook.js`, `/seller_product_import`, `/admin`):**
  - `GET /api/import-template.xlsx` generates a 3-sheet Arabic RTL ExcelJS workbook (`قائمة القطع` with 500 pre-validated rows + dropdowns, hidden `القوائم` lookup lists built dynamically from `vehicle-catalog.js` and `product-categories.js`, and `دليل الاستخدام`).
  - `POST /api/import/parse-xlsx` parses uploaded `.xlsx` files safely (enforcing `MAX_XLSX_FILE_BYTES`, `MAX_CSV_IMPORT_ROWS = 500`, max 50 columns, cell length caps, and formula-injection neutralization) and feeds rows into the exact same validator (`normalizeImportRowObject`) as RFC-4180 CSV uploads.
  - Required fields per row: `partName`, `make`, `model`, and positive numeric `price` (`quantity` must be a positive integer when provided). Upserts are idempotent via unique `(seller_id, external_key)`.
- **Admin Printable Seller Onboarding Checklist (`src/lib/seller-onboarding-checklist.js`):**
  - Generated inside `/admin` directly from `CATALOG_CATEGORIES`, `POSITION_TYPES`, and `SHOW_CONSUMABLES`.
  - Supports **Branded** and **Black & White (print-saver)** themes, renders an A4 RTL `@media print` sheet with category headers, Arabic position legend (`أ.ي`, `أ.ش`, `خ.ي`, `خ.ش`, `طقم`), condition checkboxes (`استيراد`, `جديد`, `مستعمل`), and 6 extra blank rows so field ops can onboard traditional Cairo/Giza merchants on paper and then scan the filled sheets back in via the AI Vision Scanner.

### 2.5 Lead Tracking, Zero-Login Guest Orders & Nationwide Shipping Monitor

Implemented across `src/features/orders/order-leads-shipping.js`, `server.js`, `product_info_page/code.html`, `seller_dashboard/code.html`, `admin/code.html`, and migration `020_guest_orders_leads_shipping.sql`:

- **Zero-Login Guest Order Modal (`POST /api/orders/request`):**
  - Buyers click `طلب شراء` on `/product_info_page` and immediately submit name, Egyptian mobile number (normalized via `normalizeEgyptianPhone()` to 11-digit `01XXXXXXXXX`), one of all **27 Egyptian governorates**, and delivery address notes — no sign-up wall.
  - Logged-in buyers get automatic profile prefill; guests create rows with `buyer_id = NULL` and `buyer_phone_normalized` populated.
  - When a guest later registers or logs into `/buyer_account` with the same mobile number, `POST /api/buyer/claim-guest-orders` calls the `SECURITY DEFINER` RPC `claim_guest_orders_for_current_buyer()` (deriving the verified phone strictly server-side from the JWT/profile) to attach all matching historical guest orders to their account.
- **Silent Lead Tracking & Seller ROI (`POST /api/leads`, `GET /api/seller/roi-stats`):**
  - Clicking **WhatsApp** or **Call** on a product card/detail page fires a silent background `POST /api/leads` (`lead_type: 'whatsapp' | 'phone_call'`) into `public.seller_leads` without interrupting the buyer's action.
  - `GET /api/seller/roi-stats` aggregates each seller's current-month WhatsApp leads, phone calls, and confirmed orders for the Seller Dashboard ROI strip.
- **Nationwide Shipping Monitor (`GET /api/admin/shipping-orders`, `PATCH /api/admin/orders/:orderId/shipping`):**
  - Admin operations manage nationwide fulfillment across 5 explicit shipping states:
    `pending_confirmation` → `ready_for_pickup` → `in_transit` → `delivered` (or `cancelled`), recording `tracking_code` and `monitoring_notes` with full audit logging.

---

## 3. Database Schema & Security Overview

### Entity-Relationship Diagram (11 Application Tables + `auth.users`)

```mermaid
erDiagram
    AUTH_USERS {
        uuid id PK "Supabase Auth user UUID"
        text email "Real email or synthetic phone/buyer email"
        jsonb raw_app_meta_data "Server-controlled role metadata"
        jsonb raw_user_meta_data "Display metadata"
    }

    ADMINS {
        uuid user_id PK, FK "REFERENCES auth.users(id)"
        text email UK
        text role "admin | super_admin"
        timestamptz created_at
    }

    BUYER_PROFILES {
        uuid id PK, FK "REFERENCES auth.users(id)"
        text buyer_name
        text phone
        boolean is_suspended "Admin-only"
        timestamptz created_at
        timestamptz updated_at
    }

    SELLER_PROFILES {
        uuid id PK, FK "REFERENCES auth.users(id)"
        text seller_name "Private (hidden from anon)"
        text store_name "Public storefront name"
        text phone "Public WhatsApp / contact"
        text governorate "Cairo / Giza hub"
        text area
        text address_details "Private (hidden from anon)"
        text address "Public display address"
        text[] stocked_makes "Dynamic from active listings (011/015)"
        text[] stocked_models "Dynamic from active listings (015)"
        integer default_warranty_days "Seller warranty policy (013)"
        jsonb category_warranty_days "Per-category overrides (013)"
        numeric latitude "Optional store map pin"
        numeric longitude "Optional store map pin"
        boolean track_inventory
        boolean is_verified "Admin-only; enables badge + auto-approve"
        boolean is_suspended "Admin-only"
        timestamptz created_at
        timestamptz updated_at
    }

    LISTINGS {
        uuid id PK
        uuid seller_id FK "REFERENCES auth.users(id)"
        uuid seller_profile_id FK "REFERENCES seller_profiles(id)"
        text external_key "Unique per (seller_id, external_key)"
        text part_name
        text part_number "OEM code"
        text make
        text model
        text year
        text engine_cc "Canonical CC code or 'all'/NULL (021)"
        text category "2-level Main Category"
        text subcategory "2-level Sub-part"
        text position "Side/corner preset or NULL (019)"
        text part_type "used_imported | new (014)"
        text condition_grade "Grade A/B/C (014)"
        text manufacturer_country "Origin country (014)"
        integer warranty_days "Listing warranty override (013)"
        numeric price
        integer quantity
        integer reserved_quantity "Locked by transition_order_status()"
        boolean track_inventory
        jsonb photo_urls "Max 5 URLs"
        text status "pending | approved | rejected"
        boolean is_available
        text rejection_reason "Admin-only"
        timestamptz created_at
        timestamptz updated_at
    }

    ORDERS {
        uuid id PK
        text order_number UK
        uuid listing_id FK "REFERENCES listings(id)"
        uuid seller_id FK "REFERENCES auth.users(id)"
        uuid buyer_id FK "Nullable for guest orders (020)"
        text part_name "Server-enforced snapshot"
        numeric listing_price "Server-enforced snapshot"
        integer quantity
        text buyer_name
        text buyer_contact
        text buyer_phone_normalized "Normalized 11-digit phone (020)"
        text governorate "1 of 27 Egyptian governorates (020)"
        text address_notes "Delivery notes (020)"
        text status "pending | accepted | declined | cancelled | delivered"
        text shipping_status "pending_confirmation | ready_for_pickup | in_transit | delivered | cancelled"
        text tracking_code "Courier tracking (020)"
        text monitoring_notes "Admin ops notes (020)"
        boolean stock_reserved
        timestamptz delivered_at "Recorded on delivery (018)"
        timestamptz created_at
        timestamptz updated_at
    }

    SELLER_LEADS {
        uuid id PK "Added in 020"
        uuid seller_id FK "REFERENCES auth.users(id)"
        uuid product_id FK "Nullable REFERENCES listings(id)"
        text part_name
        text lead_type "whatsapp | phone_call"
        uuid buyer_id FK "Nullable REFERENCES auth.users(id)"
        timestamptz created_at
    }

    SELLER_RATINGS {
        uuid id PK "Added in 012"
        uuid order_id FK "Delivered/completed order"
        uuid seller_id FK
        uuid buyer_id FK
        integer rating "1..5 stars (counted immediately)"
        text review_text "Optional written review"
        text review_status "none | pending | approved | rejected"
        uuid moderated_by FK
        timestamptz moderated_at
        text moderation_note
        timestamptz created_at
    }

    BUYER_RATINGS {
        uuid id PK "Added in 012"
        uuid order_id FK
        uuid seller_id FK
        uuid buyer_id FK
        integer rating "1..5 stars only (no text)"
        timestamptz created_at
    }

    CUSTOM_REQUESTS {
        uuid id PK
        uuid user_id FK "Nullable"
        uuid assigned_seller_id FK "Matched seller (011)"
        text car_details
        text vin
        text part_description
        text whatsapp_phone
        text requester_name
        text status "pending | contacted | fulfilled | closed"
        text source
        text admin_notes
        timestamptz created_at
        timestamptz updated_at
    }

    PLATFORM_SETTINGS {
        integer id PK "Singleton id = 1"
        boolean banner_enabled
        text banner_text_ar
        text banner_text_en
        boolean auto_approve_listings
        boolean maintenance_mode
        boolean show_trending_chips "Toggle homepage chips (017)"
        jsonb trending_chips
        timestamptz updated_at
        uuid updated_by FK
    }

    ADMIN_AUDIT_LOGS {
        uuid id PK
        uuid admin_id FK
        text admin_email
        text action
        text target_type
        text target_id
        jsonb details
        timestamptz created_at
    }

    AUTH_USERS ||--o| ADMINS : "admin role"
    AUTH_USERS ||--o| BUYER_PROFILES : "buyer profile"
    AUTH_USERS ||--o| SELLER_PROFILES : "store profile"
    AUTH_USERS ||--o{ LISTINGS : "publishes"
    SELLER_PROFILES ||--o{ LISTINGS : "links store"
    LISTINGS ||--o{ ORDERS : "ordered via"
    AUTH_USERS ||--o{ ORDERS : "buyer or seller"
    AUTH_USERS ||--o{ SELLER_LEADS : "receives leads"
    LISTINGS ||--o{ SELLER_LEADS : "lead source"
    ORDERS ||--o| SELLER_RATINGS : "buyer rates seller"
    ORDERS ||--o| BUYER_RATINGS : "seller rates buyer"
    AUTH_USERS ||--o{ CUSTOM_REQUESTS : "submits or assigned"
    AUTH_USERS ||--o{ PLATFORM_SETTINGS : "updates"
    AUTH_USERS ||--o{ ADMIN_AUDIT_LOGS : "records"
```

### Order & Inventory Lifecycle (Atomic RPC + Realtime)

Direct `UPDATE` on `public.orders` is revoked from `authenticated`. All state transitions pass through `public.transition_order_status(p_order_id UUID, p_new_status TEXT)` with `FOR UPDATE` row locks on both `orders` and `listings`:

```mermaid
sequenceDiagram
    autonumber
    actor Buyer as Buyer or Guest (/product_info_page)
    participant API as Express Server (/api/orders/request)
    participant PG as PostgREST + PostgreSQL
    participant RPC as transition_order_status() RPC
    participant RT as Supabase Realtime (WebSocket)
    actor Seller as Seller Dashboard (/seller_dashboard)
    actor Admin as Admin Shipping Monitor (/admin)

    Note over Buyer,PG: Phase 1 - Order Creation (Zero-Login Guest or Authenticated Buyer)
    Buyer->>API: POST /api/orders/request (listingId, qty, phone, governorate, address)
    API->>PG: Validate approved listing, normalize phone, insert into public.orders
    PG-->>API: 201 Created (order row with status=pending, shipping_status=pending_confirmation)
    API-->>Buyer: Return order number and confirmation modal
    PG-->>RT: WAL INSERT broadcast on public.orders
    RT-->>Seller: Real-time alert and order badge increment

    Note over Seller,RPC: Phase 2 - Seller Accepts Order (Atomic Stock Reservation)
    Seller->>RPC: rpc(transition_order_status, order_id, accepted)
    RPC->>PG: Lock order and listing FOR UPDATE and verify seller_id or is_admin()
    RPC->>PG: Increment listings.reserved_quantity and set orders.stock_reserved=true
    RPC-->>Seller: Updated order and remaining available stock
    PG-->>RT: WAL UPDATE broadcast on public.orders
    RT-->>Buyer: Live order status updates

    Note over Seller,Admin: Phase 3 - Nationwide Shipping and Delivery
    Admin->>API: PATCH /api/admin/orders/:id/shipping (ready_for_pickup -> in_transit -> delivered)
    API->>PG: Update shipping_status, tracking_code, monitoring_notes + admin_audit_logs
    Seller->>RPC: rpc(transition_order_status, order_id, delivered)
    RPC->>PG: Decrement quantity and reserved_quantity, stamp delivered_at
    PG-->>RT: Broadcast delivered status (unlocks post-sale ratings)
```

### SQL Migration History (`supabase/migrations/001`–`020`)

Apply migrations strictly in numerical order. **Next migration prefix MUST be `021_...`** (duplicate prefixes collide on `schema_migrations_pkey`).

| Prefix | File | Purpose |
| :---: | :--- | :--- |
| `001` | `001_initial_schema.sql` | Core 6 tables (`admins`, `buyer_profiles`, `seller_profiles`, `listings`, `orders`, `custom_requests`), triggers, `transition_order_status()`, `sync_seller_track_inventory()`, `listing-photos` bucket, Realtime publication. |
| `002` | `002_seller_self_confirm.sql` | Seller self-confirm/unconfirm rules inside listing moderation trigger. |
| `003` | `003_update_synthetic_email_domains.sql` | Migrated synthetic phone auth domains to `@phone-login.souqalasli.com` / `@buyer-login.souqalasli.com`. |
| `004` | `004_performance_and_security_hardening.sql` | Revoked direct `UPDATE` on `orders`, InitPlan RLS optimization, partial browse index, `get_available_vehicle_options()`. |
| `005` | `005_security_audit_hardening.sql` | Authoritative `enforce_order_snapshot_integrity()` trigger and hardened role helper functions. |
| `006` | `006_prelaunch_security_hardening.sql` | Blocked rejected-listing bypass, locked `reserved_quantity`, narrowed `anon` columns on `seller_profiles`, revoked direct `anon` inserts on `custom_requests`. |
| `007` | `007_admin_control_center.sql` | Added `platform_settings` (singleton `id=1`), `admin_audit_logs`, verification/suspension columns, and profile flag guards. |
| `008` | `008_verified_seller_auto_approve.sql` | Verified-seller auto-approve, rate-limited `submit_public_custom_request()` RPC, explicit `service_role` grants. |
| `009` | `009_fix_rls_recursion_and_moderation.sql` | Eliminated RLS recursion via `SECURITY DEFINER` helpers (`is_seller_suspended`, `is_seller_verified`, `seller_has_active_listings`) and reconciled `enforce_listing_moderation_rules()`. |
| `010` | `010_seed_dummy_catalog.sql` | Idempotent seed baseline for marketplace demo/verification. |
| `011` | `011_seller_specialties_and_request_assignment.sql` | Seller stocked makes/models, request assignment (`assigned_seller_id`), and `enforce_custom_request_update_rules()`. |
| `012` | `012_ratings_and_reviews.sql` | Added `seller_ratings` (stars + admin-moderated text) and `buyer_ratings` (stars only) tied to delivered orders. |
| `013` | `013_seller_warranty_settings.sql` | Per-seller default warranty days, per-category warranty map, and per-listing warranty overrides. |
| `014` | `014_part_type_and_condition.sql` | Part type (`used_imported` vs `new`), 3-level condition grade, and manufacturer country. |
| `015` | `015_dynamic_seller_vehicles.sql` | Automatic trigger (`sync_seller_profile_vehicles`) syncing seller stocked makes/models from active listings. |
| `016` | `016_unverified_seller_marketplace_gating.sql` | Gates public marketplace visibility to verified sellers (`is_seller_verified`). |
| `017` | `017_trending_chips_visibility.sql` | Admin toggle (`show_trending_chips`) for homepage trending search chips. |
| `018` | `018_order_delivered_timestamp.sql` | Stamps `orders.delivered_at` inside `transition_order_status()` and trigger. |
| `019` | `019_listing_position.sql` | Adds `listings.position` side/corner attribute (nullable when `position_type = 'none'`). |
| `020` | `020_guest_orders_leads_shipping.sql` | Nullable `orders.buyer_id`, normalized buyer phone, 27-governorate shipping monitor columns, `public.seller_leads` table, and `claim_guest_orders_for_current_buyer()` RPC. |

### Auth Roles, RLS & Mandatory Database Guardrails

| Role | Identity Mechanism | Access Boundaries |
| :--- | :--- | :--- |
| **Guest (`anon`)** | Unauthenticated visitor | Reads approved/available listings from verified sellers, public `seller_profiles` columns only (never `seller_name` or `address_details`), and `platform_settings`. Places guest orders via `POST /api/orders/request`, logs leads via `POST /api/leads`, and submits sourcing requests via `POST /api/custom-requests`. |
| **Buyer (`authenticated`)** | Synthetic `<phone>@buyer-login.souqalasli.com` + password, or Google OAuth | Manages own `buyer_profiles` row (cannot self-delete to prevent role escalation), views/claims own orders by verified phone, submits post-delivery seller ratings. Determined by `public.is_buyer_user()` (never trusts client-editable `user_metadata`). |
| **Seller (`authenticated`)** | Synthetic `<phone>@phone-login.souqalasli.com` + password, or Google OAuth | Manages own `seller_profiles` (cannot self-modify `is_verified` or `is_suspended`), CRUDs own listings, transitions own orders via `transition_order_status()`, views own `seller_leads`/ROI, sets warranty policies, uses AI handwritten scanner and CSV/XLSX bulk import. |
| **Admin / Super Admin** | Google OAuth or Admin Email OTP (`POST /api/admin/auth/send-otp`) verified against `public.admins` | Full moderation, user verify/suspend, team management (Super Admin), on-behalf single/bulk listing uploads, shipping status updates, review moderation, and immutable `admin_audit_logs`. |

> **Critical Supabase Guardrail — Data API "Automatically expose new tables" is DISABLED:**  
> Every new table, public column on `seller_profiles`, or RPC added in future migrations **MUST** include explicit `GRANT` statements for `anon`, `authenticated`, and `service_role`, followed by:
>
> ```sql
> NOTIFY pgrst, 'reload schema';
> ```
>
> Also keep **Confirm Email DISABLED** under *Supabase Auth → Providers → Email* so phone-mapped synthetic email accounts can sign up immediately without undeliverable confirmation emails.

---

## 4. Testing & QA Guide

Run the full verification suite before pushing:

```bash
npm run build   # Rebuilds app.css + runs test/syntax.test.js
npm test        # Runs all 45 node:test suites (299 assertions)
```

### Complete Test Suite Inventory

| Test File | Coverage |
| :--- | :--- |
| `test/syntax.test.js` *(via `npm run lint`)* | Parses every `.js` module and every inline `<script>` inside all HTML pages to catch syntax errors before runtime. |
| `test/server.test.js` | Port resolution (`NGINX_PORT` isolation), security headers & CSP, canonical HTML routes, `/architecture` viewer, and doc/key-leak checks. |
| `test/security-and-auth.test.js` | Origin/CSRF enforcement, XSS escaping, `.gitignore` & `.env.example` hardening, migration `006` triggers, and error sanitization. |
| `test/supabase-migration.test.js` | Sequential unique SQL migration prefixes, idempotent DDL, no hardcoded `sb_secret_`, public config isolation, and PostgreSQL row mappers. |
| `test/admin-system.test.js` | `/admin` auth bootstrap, seller verification, user suspension, team CRUD, on-behalf listing uploads, and audit logging. |
| `test/blocking-and-monitoring.test.js` | Suspended-seller blocking, client error reporting endpoint, and structured Sentry/error monitor forwarding. |
| `test/rate-and-payload-limits.test.js` | Tiered Express rate limits, Upstash Redis store fallback, and request body size caps. |
| `test/timeouts-and-pooling.test.js` | HTTP server timeouts, `withTimeout` / `fetchWithTimeout` abort handling, concurrency limiter, and client pooling. |
| `test/caching.test.js` | Cache-Control headers (`no-cache` for mutable JS, immutable/SWR for images), `sw.js` cache behavior, and client TTL cache. |
| `test/error-handling-and-compression.test.js` | Gzip/Brotli compression, JSON error envelopes, and 404/500 handler safety. |
| `test/stateless-and-storage.test.js` | Stateless S3/R2 SigV4 presigning, Cloudinary upload config, and Supabase Storage photo upload/cleanup. |
| `test/optimization-and-stability.test.js` | Static `/app.css` (zero Tailwind Play CDN), lightweight `seller-locale.js`, and Supabase admin client singleton caching. |
| `test/skeleton-loading.test.js` | Skeleton loader components and non-blocking page hydration states. |
| `test/mobile-rtl-ux.test.js` | RTL layout, Material Symbols FOUT prevention (`display=block` + `icons-ready`), SEO/JSON-LD, `viewport-fit=cover`, and mobile nav/headers. |
| `test/buyer-navigation.test.js` | Shared header/bottom-nav visibility rules across guest, buyer, and seller sessions. |
| `test/buyer-signup-order-redirect.test.js` | Buyer profile persistence before auth broadcast, safe `returnTo` redirect, and `?order=1` modal hydration. |
| `test/seller-auth.test.js` | Phone-mapped synthetic email login, OAuth callback bridge, and seller session flows. |
| `test/seller-role-guard.test.js` | Prevents buyer accounts from accessing seller-only dashboards and creation flows. |
| `test/seller-dashboard.test.js` | Seller order queue, stock tracking toggle, bulk actions, and inventory filter behavior. |
| `test/seller-onboarding-checklist.test.js` | Dynamic A4 RTL printable onboarding checklist generation (Branded & B&W themes, catalog/position sync). |
| `test/seller-specialties-and-assignment.test.js` | Seller stocked makes/models derivation and admin custom-request seller assignment. |
| `test/sellers-directory-and-profile.test.js` | Public `/sellers` directory, `/seller_profile` storefront data, and unverified-seller gating. |
| `test/sellers-nearby-map.test.js` | Google Maps location pin rendering, geocoding proxy, and nearby seller distance sorting. |
| `test/vehicle-catalog.test.js` | 61 makes / 572 models dataset, 1980–2027 years, Arabic normalization, bilingual fuzzy search, and combobox wiring. |
| `test/parts-search.test.js` | Bilingual search normalization, colloquial Egyptian aliases, diacritic folding, and recent/voice search. |
| `test/nested-search-and-trending.test.js` | Cascading Make → Model → Year → Category → Part search bar and admin-controlled trending chips. |
| `test/dropdown-chain.test.js` | Dependent vehicle/category dropdown transitions and empty/reset state handling. |
| `test/visual-part-finder.test.js` | All 11 static `/public/diagrams/*.jpg` assets, 100% catalog pin/hitZone integrity, consumable filtering, smart set-matching, and `/explorer` serving. |
| `test/handwritten-sheet-scanner.test.js` | Gemini Vision schema & prompts, Arabic-Indic numerals, bundle pricing, discounts/deposits, and `POST /api/scan-handwritten-sheet`. |
| `test/csv-import.test.js` | RFC-4180 CSV parser, ExcelJS XLSX template download, workbook parser, and row validation rules. |
| `test/dummy-catalog.test.js` | Deterministic virtual dummy catalog fallback and real-vs-dummy listing blending. |
| `test/part-condition.test.js` | Used-imported vs. new part types, 3-tier condition grades, and manufacturer countries. |
| `test/part-placeholders.test.js` | Dynamic SVG part placeholder resolution and real photo precedence. |
| `test/product-creation-camera.test.js` | Camera capture workflow, photo limits, and single listing creation validation. |
| `test/product-order-modal.test.js` | Order confirmation modal UI and optional shipping video banner rendering. |
| `test/product-redirect.test.js` | Canonical product URL routing and safe listing lookup redirects. |
| `test/listing-action-text.test.js` | Consistent Arabic/English CTA labeling on marketplace listing cards. |
| `test/order-date.test.js` | Order timestamp formatting and Cairo timezone consistency. |
| `test/order-number.test.js` | Deterministic unique `ORD-...` generation and legacy order number fallback. |
| `test/order-pagination.test.js` | 10-per-page seller/buyer order pagination logic and boundary handling. |
| `test/order-notifications.test.js` | Browser desktop notification permissions, payload formatting, and SW click routing. |
| `test/order-leads-shipping.test.js` | All 27 Egyptian governorates, phone normalization, guest order creation, phone-based claiming, silent WhatsApp/Call leads, Seller ROI, and Admin Shipping Monitor. |
| `test/ratings-and-reviews.test.js` | Post-delivery rating eligibility, immediate star aggregation, admin written-review moderation, and seller-to-buyer star-only rules. |
| `test/warranty-policy.test.js` | Per-seller dynamic warranty days (1–365), category overrides, bulk apply, and listing card warranty badges. |
| `test/qa-fixes-b02-b03-b04.test.js` | Regression tests covering verified QA bug fixes across storefront and seller flows. |

---

## 5. Known Technical Debt & First-Week Engineer Priorities

To help an incoming engineer make high-impact improvements right away, here are the honest current trade-offs in the codebase:

1. **Modularize `server.js` (High Priority):**
   - `server.js` is currently ~6,000 lines housing middleware, HTML routing, auth helpers, admin APIs, seller APIs, guest orders, leads, ratings, XLSX import, and Gemini scanner endpoints in one file.
   - **Recommended first step:** Split into focused Express routers under `src/routes/` (`admin.js`, `orders.js`, `sellers.js`, `imports.js`, `pages.js`) and extract shared auth/origin middleware into `src/middleware/` while keeping `createApp()` exported for `test/*.test.js`.
2. **Remove Hardcoded Supabase Public Fallbacks Before Public Deployment:**
   - `src/shared/lib/supabase.js` (lines 5–6) and `src/lib/supabase-server.js` (lines 9–10) retain fallback constants for a live Supabase URL and browser publishable key so zero-config previews work out of the box.
   - **Action:** Once all staging/production environments reliably inject `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`, remove those hardcoded defaults so the repository is completely environment-agnostic.
3. **Audit Supabase RLS Policies & Server-Side Admin/Seller Authorization:**
   - Review migrations `001`–`020` collectively against the live database to confirm every column added in `011`–`020` (especially `seller_profiles` public vs. private columns, `orders` guest rows with `buyer_id IS NULL`, and `seller_leads`) has minimal least-privilege `GRANT`s and matching Express Bearer JWT + ownership checks on every `/api/admin/*` and `/api/seller/*` route.
   - Also externalize the bootstrap super-admin email into an environment variable (e.g., `SUPER_ADMIN_EMAILS`) rather than relying on a single hardcoded bootstrap email.
4. **Standardize Lockfiles (`bun.lock` vs. `package-lock.json`):**
   - The repo currently tracks `bun.lock` while `package.json` scripts and CI instructions assume Node/npm. Pick one package manager for the team—either commit to Bun in CI/Docker or remove `bun.lock` and commit `package-lock.json`.
5. **Production Scale & Search Readiness (Post-Week-1):**
   - Configure Upstash Redis (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`) and `SENTRY_DSN` before multi-instance production traffic.
   - Once real inventory scales past ~10,000 listings, disable `ENABLE_VIRTUAL_DUMMY_CATALOG` in `src/features/listings/dummy-catalog.js` and migrate catalog search/filtering from client-side slices to a server-paginated PostgreSQL RPC backed by `pg_trgm` GIN indexes.
