import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createApp } from '../server.js';
import { getSupabaseAdminClient, resolvePublicSupabaseEnv } from '../src/shared/server/supabase-server.js';
import {
  mapBuyerProfileRowToClient,
  mapSellerProfileRowToClient,
  mapListingRowToClient,
  mapListingClientToRow,
  mapOrderRowToClient,
  mapCustomRequestToRow,
  generateProductUuid
} from '../supabase-client.js';

async function startTestServer(appInstance, t) {
  const server = appInstance.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('all legacy Firebase files are removed and no application source imports Firebase or hardcodes sb_secret_', async () => {
  const removedFiles = [
    '../.firebaserc',
    '../firebase.json',
    '../firebase-applet-config.json',
    '../firebase-blueprint.json',
    '../firestore.rules',
    '../storage.rules',
    '../firebase-client.js',
    '../vercel.json'
  ];
  for (const rel of removedFiles) {
    assert.equal(existsSync(new URL(rel, import.meta.url)), false, `${rel} should be removed`);
  }

  const appFiles = [
    '../package.json',
    '../server.js',
    '../src/shared/lib/supabase.js',
    '../src/shared/server/supabase-server.js',
    '../supabase-client.js',
    '../src/shared/server/stateless-media.js',
    '../src/shared/lib/media-storage.js',
    '../src/shared/lib/buyer-navigation.js',
    '../src/features/listings/parts-search-ui.js',
    '../src/features/orders/custom-requests.js',
    '../src/shared/lib/seller-locale.js',
    '../sw.js',
    '../.env.example',
    '../home_page/code.html',
    '../listing_page/code.html',
    '../src/features/listings/listing-page.page.js',
    '../product_info_page/code.html',
    '../src/features/listings/product-info.page.js',
    '../login/code.html',
    '../buyer_account/code.html',
    '../seller_account/code.html',
    '../seller_dashboard/code.html',
    '../seller_product_creation/code.html',
    '../seller_product_import/code.html'
  ];

  for (const rel of appFiles) {
    const content = await readFile(new URL(rel, import.meta.url), 'utf8');
    assert.doesNotMatch(content, /firebase\/(app|auth|firestore|storage)|firebase-admin|gstatic\.com\/firebasejs|firebase-client\.js/i, `${rel} must not import Firebase`);
    assert.doesNotMatch(content, /sb_secret_[A-Za-z0-9_-]{8,}/, `${rel} must never hardcode a Supabase secret key`);
  }

  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.dependencies['@supabase/supabase-js'], 'package.json includes @supabase/supabase-js');
  assert.equal(pkg.dependencies.firebase, undefined, 'package.json does not include firebase');
  assert.equal(pkg.devDependencies?.['@firebase/eslint-plugin-security-rules'], undefined, 'package.json does not include firebase eslint plugin');
});

test('PostgreSQL migration 001_initial_schema.sql defines normalized tables, indexes, explicit Data API grants, RLS, RPCs, Storage, and Realtime', async () => {
  const sql = await readFile(new URL('../supabase/migrations/001_initial_schema.sql', import.meta.url), 'utf8');

  // 1. All 6 normalized relational tables
  const tables = ['admins', 'buyer_profiles', 'seller_profiles', 'listings', 'orders', 'custom_requests'];
  for (const tbl of tables) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}\\b`, 'i'), `Creates table public.${tbl}`);
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${tbl}\\s+ENABLE ROW LEVEL SECURITY;`, 'i'), `Enables RLS on public.${tbl}`);
  }

  // 2. UUID PKs, TIMESTAMPTZ, CHECK constraints, and B-tree indexes
  assert.match(sql, /UUID\s+PRIMARY KEY/i);
  assert.match(sql, /TIMESTAMPTZ/i);
  assert.match(sql, /CHECK\s*\(\s*status\s+IN\s*\('pending',\s*'approved',\s*'rejected'\)\s*\)/i);
  assert.match(sql, /CHECK\s*\(\s*status\s+IN\s*\('pending',\s*'accepted',\s*'declined',\s*'cancelled',\s*'delivered'\)\s*\)/i);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_listings_public_browse/i);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_listings_seller_status_created/i);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_listings_category_subcategory/i);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_listings_price/i);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_orders_seller_created/i);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_orders_buyer_created/i);

  // 3. CRITICAL: Explicit Data API Schema & Table GRANTs (for projects where auto-expose is disabled)
  assert.match(sql, /GRANT USAGE ON SCHEMA public TO anon, authenticated;/i);
  assert.match(sql, /GRANT SELECT ON TABLE public\.admins TO authenticated;/i);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.buyer_profiles TO authenticated;/i);
  assert.match(sql, /GRANT SELECT ON TABLE public\.seller_profiles TO anon;/i);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.seller_profiles TO authenticated;/i);
  assert.match(sql, /GRANT SELECT ON TABLE public\.listings TO anon;/i);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.listings TO authenticated;/i);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE ON TABLE public\.orders TO authenticated;/i);
  assert.match(sql, /GRANT INSERT ON TABLE public\.custom_requests TO anon;/i);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.custom_requests TO authenticated;/i);

  // 4. Primary admin email & moderation triggers
  assert.match(sql, /o\.saleh\.se@gmail\.com/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.transition_order_status/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.sync_seller_track_inventory/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.transition_order_status/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.sync_seller_track_inventory/i);

  // 5. Storage bucket + storage RLS policies + Realtime publication
  assert.match(sql, /INSERT INTO storage\.buckets[\s\S]*?'listing-photos'/i);
  assert.match(sql, /CREATE POLICY "listing_photos_public_read"/i);
  assert.match(sql, /CREATE POLICY "listing_photos_seller_insert"/i);
  assert.match(sql, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.orders/i);
});

test('client Supabase helper never uses secret key and server admin client requires SUPABASE_SECRET_KEY in env', async () => {
  const clientLib = await readFile(new URL('../src/shared/lib/supabase.js', import.meta.url), 'utf8');
  assert.doesNotMatch(clientLib, /process\.env\.SUPABASE_SECRET_KEY|procEnv\.SUPABASE_SECRET_KEY/);

  // Server helper throws cleanly when SUPABASE_SECRET_KEY is absent
  assert.throws(
    () => getSupabaseAdminClient({ SUPABASE_URL: 'https://bnmkyitgqwlmndhjxncp.supabase.co' }),
    /SUPABASE_SECRET_KEY/
  );

  // Public env resolver supports SUPABASE_*, VITE_SUPABASE_*, and NEXT_PUBLIC_SUPABASE_*
  const fromVite = resolvePublicSupabaseEnv({
    VITE_SUPABASE_URL: 'https://example.supabase.co/',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_123'
  });
  assert.equal(fromVite.supabaseUrl, 'https://example.supabase.co');
  assert.equal(fromVite.supabasePublishableKey, 'sb_publishable_test_123');
});

test('GET /api/config/public exposes only public Supabase URL and publishable key, never secret keys', async t => {
  const originalSecret = process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_unit_test_dummy_value';
  t.after(() => {
    if (originalSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = originalSecret;
  });

  const app = createApp();
  const base = await startTestServer(app, t);

  const res = await fetch(`${base}/api/config/public`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.match(body.supabaseUrl, /^https:\/\/.+\.supabase\.co$/);
  assert.match(body.supabasePublishableKey, /^sb_publishable_/);
  assert.equal(JSON.stringify(body).includes('sb_secret_'), false);
  assert.equal(body.supabaseSecretKey, undefined);
});

test('pure relational row mappers convert PostgreSQL snake_case rows and joined relations cleanly', () => {
  const sellerId = generateProductUuid();
  const listingId = generateProductUuid();
  const buyerId = generateProductUuid();
  const orderId = generateProductUuid();

  // Buyer profile mapper
  const buyer = mapBuyerProfileRowToClient({
    id: buyerId,
    buyer_name: 'أحمد علي',
    phone: '01012345678',
    created_at: '2026-11-24T10:00:00Z'
  });
  assert.deepEqual(buyer, {
    id: buyerId,
    buyerName: 'أحمد علي',
    phone: '01012345678',
    accountType: 'buyer',
    isSuspended: false,
    createdAt: '2026-11-24T10:00:00Z',
    updatedAt: null
  });

  // Seller profile mapper
  const seller = mapSellerProfileRowToClient({
    id: sellerId,
    seller_name: 'محمود حسن',
    store_name: 'الأصلي لقطع الغيار',
    phone: '01122334455',
    governorate: 'القاهرة',
    area: 'مدينة نصر',
    address_details: 'شارع مصطفى النحاس محل 12',
    address: 'القاهرة، مدينة نصر - شارع مصطفى النحاس محل 12',
    track_inventory: true
  });
  assert.equal(seller.storeName, 'الأصلي لقطع الغيار');
  assert.equal(seller.trackInventory, true);

  // Listing client -> row -> client with joined seller_profile
  const row = mapListingClientToRow({
    id: listingId,
    partName: 'اسكترا دركسيون كهرباء',
    partNumber: '45510-02200',
    make: 'Toyota',
    model: 'Corolla',
    year: '2016',
    category: 'عفشة',
    subcategory: 'دركسيون (جريدة)',
    price: 6850,
    quantity: 3,
    reservedQuantity: 1,
    trackInventory: true,
    warrantyDays: 14,
    photoUrls: ['https://cdn.example.com/a.webp']
  }, sellerId);

  assert.equal(row.seller_id, sellerId);
  assert.equal(row.make, 'toyota');
  assert.equal(row.model, 'corolla');
  assert.equal(row.status, 'pending');
  assert.equal(row.is_available, true);

  const mappedListing = mapListingRowToClient({
    ...row,
    seller_profile: {
      store_name: 'الأصلي لقطع الغيار',
      phone: '01122334455',
      address: 'القاهرة، مدينة نصر'
    }
  });
  assert.equal(mappedListing.sellerName, 'الأصلي لقطع الغيار');
  assert.equal(mappedListing.sellerContact, '01122334455');
  assert.equal(mappedListing.sellerLocation, 'القاهرة، مدينة نصر');
  assert.equal(mappedListing.partNumber, '', 'part number/OEM removed from client mapping');

  // Order mapper with joined listing fallback
  const mappedOrder = mapOrderRowToClient({
    id: orderId,
    order_number: 'ORD-261124-12345',
    listing_id: listingId,
    seller_id: sellerId,
    buyer_id: buyerId,
    quantity: 2,
    buyer_name: 'أحمد علي',
    buyer_contact: '01012345678',
    status: 'accepted',
    stock_reserved: true,
    listing: {
      part_name: 'اسكترا دركسيون كهرباء',
      part_number: '45510-02200',
      make: 'toyota',
      model: 'corolla',
      year: '2016',
      price: 6850,
      seller_name: 'الأصلي لقطع الغيار',
      seller_contact: '01122334455'
    }
  });
  assert.equal(mappedOrder.orderNumber, 'ORD-261124-12345');
  assert.equal(mappedOrder.partName, 'اسكترا دركسيون كهرباء');
  assert.equal(mappedOrder.sellerContact, '01122334455');
  assert.equal(mappedOrder.stockReserved, true);

  // Custom request mapper
  const reqRow = mapCustomRequestToRow({
    carDetails: 'تويوتا كورولا 2016',
    partDescription: 'اسكترا كهرباء أصلية',
    whatsappPhone: '01012345678',
    userId: buyerId,
    source: 'home_page'
  });
  assert.equal(reqRow.car_details, 'تويوتا كورولا 2016');
  assert.equal(reqRow.whatsapp_phone, '01012345678');
  assert.equal(reqRow.user_id, buyerId);
  assert.equal(reqRow.status, 'pending');
});

test('supabase-client.js never chains .catch() or .finally() directly on PostgrestFilterBuilder Thenables', async () => {
  const clientSrc = await Promise.all([
      readFile(new URL('../src/features/auth/auth-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/seller-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/listings/listings-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/orders/orders-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/orders/custom-requests-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/admin/platform-settings-api.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n'));
  assert.doesNotMatch(
    clientSrc,
    /supabase\.(rpc|from)\([^;]*?\)\s*\.(catch|finally)\s*\(/s,
    'supabase.rpc() and supabase.from() return PostgrestFilterBuilder Thenables without .catch()/.finally(); wrap in Promise.resolve().then(...) or await'
  );
});

test('batchImportListings returns imported/errors arrays matching seller_product_import consumer contract', async () => {
  const clientSrc = await readFile(new URL('../src/features/listings/listings-api.js', import.meta.url), 'utf8');
  const batchFn = clientSrc.match(/export async function batchImportListings[\s\S]*?\n\}/)?.[0] || '';
  assert.match(batchFn, /return\s*\{[\s\S]*\bimported\b[\s\S]*\berrors\s*:\s*failedRows\b[\s\S]*\bsuccessCount\b[\s\S]*\bfailedCount\b/);

  const importHtml = `${await readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8')}`;
  assert.match(importHtml, /Array\.isArray\(importResult\?\.imported\)/);
  assert.match(importHtml, /Array\.isArray\(importResult\?\.errors\)/);
  assert.doesNotMatch(importHtml, /\balert\s*\(/);
});

test('all SQL migrations use unique numeric prefixes and idempotent CREATE statements', async () => {
  const migrationsDir = new URL('../supabase/migrations/', import.meta.url);
  const files = (await readdir(migrationsDir)).filter(f => f.endsWith('.sql')).sort();
  assert.ok(files.length >= 8, 'expected at least 8 SQL migrations');

  const seenPrefixes = new Set();
  for (const file of files) {
    const prefixMatch = file.match(/^(\d+)_/);
    assert.ok(prefixMatch, `${file} must start with a numeric prefix`);
    assert.equal(seenPrefixes.has(prefixMatch[1]), false, `duplicate migration prefix ${prefixMatch[1]} in ${file}`);
    seenPrefixes.add(prefixMatch[1]);

    const sql = await readFile(new URL(file, migrationsDir), 'utf8');
    const lines = sql.split('\n');
    lines.forEach((line, idx) => {
      const policyMatch = line.match(/CREATE POLICY\s+"([^"]+)"/i);
      if (policyMatch) {
        const context = lines.slice(Math.max(0, idx - 4), idx).join('\n');
        assert.ok(
          context.includes(`DROP POLICY IF EXISTS "${policyMatch[1]}"`),
          `${file}:${idx + 1} CREATE POLICY "${policyMatch[1]}" must be preceded by DROP POLICY IF EXISTS "${policyMatch[1]}"`
        );
      }
      const triggerMatch = line.match(/CREATE TRIGGER\s+(\S+)/i);
      if (triggerMatch) {
        const context = lines.slice(Math.max(0, idx - 3), idx).join('\n');
        assert.ok(
          context.includes(`DROP TRIGGER IF EXISTS ${triggerMatch[1]}`),
          `${file}:${idx + 1} CREATE TRIGGER ${triggerMatch[1]} must be preceded by DROP TRIGGER IF EXISTS`
        );
      }
      assert.doesNotMatch(line, /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF NOT EXISTS)/i, `${file}:${idx + 1} non-idempotent CREATE INDEX`);
      assert.doesNotMatch(line, /CREATE TABLE\s+(?!IF NOT EXISTS)/i, `${file}:${idx + 1} non-idempotent CREATE TABLE`);
    });
  }
});



