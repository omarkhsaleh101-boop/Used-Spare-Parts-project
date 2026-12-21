import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.js';
import {
  DEFAULT_WARRANTY_DAYS,
  formatCompactWarrantyLabel,
  formatWarrantyDaysPhrase,
  formatWarrantyLabel,
  normalizeCategoryWarrantyMap,
  normalizeSellerWarrantyPolicy,
  normalizeWarrantyDays,
  resolveSellerWarrantyDaysForCategory,
  validateWarrantyDays
} from '../src/features/listings/warranty-policy.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function createMockAdminClient({
  sellerProfiles = [],
  listings = [],
  auditLogs = [],
  missingWarrantyColumns = false
} = {}) {
  const tables = {
    seller_profiles: sellerProfiles.map(r => ({ ...r })),
    listings: listings.map(r => ({ ...r })),
    admin_audit_logs: auditLogs.map(r => ({ ...r })),
    admins: [],
    buyer_profiles: []
  };

  function makeBuilder(tableName) {
    let op = 'select';
    let selectCols = '*';
    let updatePatch = null;
    let insertRows = null;
    const filters = [];
    let orderSpec = null;
    let limitCount = null;
    let expectSingle = false;

    const builder = {
      select(cols = '*') {
        selectCols = cols;
        return builder;
      },
      update(patch) {
        op = 'update';
        updatePatch = patch;
        return builder;
      },
      insert(rows) {
        op = 'insert';
        insertRows = Array.isArray(rows) ? rows : [rows];
        return builder;
      },
      eq(col, val) {
        filters.push({ type: 'eq', col, val });
        return builder;
      },
      in(col, vals) {
        filters.push({ type: 'in', col, vals: Array.isArray(vals) ? vals : [] });
        return builder;
      },
      order(col, opts = {}) {
        orderSpec = { col, ascending: opts.ascending !== false };
        return builder;
      },
      limit(n) {
        limitCount = n;
        return builder;
      },
      maybeSingle() {
        expectSingle = true;
        return builder;
      },
      then(resolve, reject) {
        try {
          if (tableName === 'seller_profiles' && missingWarrantyColumns) {
            const mentionsWarranty = String(selectCols || '').includes('default_warranty_days')
              || (updatePatch && ('default_warranty_days' in updatePatch || 'category_warranty_days' in updatePatch));
            if (mentionsWarranty) {
              return Promise.resolve({
                data: null,
                error: { code: '42703', message: 'column seller_profiles.default_warranty_days does not exist' }
              }).then(resolve, reject);
            }
          }

          const rows = tables[tableName] || [];
          const matches = (row) => filters.every(f => {
            if (f.type === 'eq') return row[f.col] === f.val;
            if (f.type === 'in') return f.vals.includes(row[f.col]);
            return true;
          });

          if (op === 'insert') {
            const inserted = insertRows.map((r, i) => {
              const row = {
                id: r.id || `${tableName}-${rows.length + i + 1}`,
                created_at: r.created_at || new Date(Date.now() + i).toISOString(),
                ...r
              };
              rows.push(row);
              return { ...row };
            });
            return Promise.resolve({ data: expectSingle ? inserted[0] : inserted, error: null }).then(resolve, reject);
          }

          if (op === 'update') {
            const updated = [];
            for (const row of rows) {
              if (matches(row)) {
                Object.assign(row, updatePatch);
                updated.push({ ...row });
              }
            }
            return Promise.resolve({ data: expectSingle ? (updated[0] || null) : updated, error: null }).then(resolve, reject);
          }

          let matched = rows.filter(matches).map(r => ({ ...r }));
          if (orderSpec) {
            matched.sort((a, b) => {
              const av = a[orderSpec.col] ?? '';
              const bv = b[orderSpec.col] ?? '';
              return orderSpec.ascending
                ? String(av).localeCompare(String(bv))
                : String(bv).localeCompare(String(av));
            });
          }
          if (limitCount !== null) matched = matched.slice(0, limitCount);
          return Promise.resolve({ data: expectSingle ? (matched[0] || null) : matched, error: null }).then(resolve, reject);
        } catch (err) {
          return Promise.reject(err).then(resolve, reject);
        }
      }
    };
    return builder;
  }

  return {
    tables,
    from: (tableName) => makeBuilder(tableName)
  };
}

async function startTestServer({ adminClient, claimsByToken = {} } = {}) {
  const app = createApp({
    logger: { log() {}, warn() {}, error() {} },
    getAdminClient: () => adminClient,
    verifyIdToken: async (token) => {
      if (claimsByToken[token]) return claimsByToken[token];
      throw new Error('invalid token');
    }
  });
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise(resolve => server.close(resolve))
  };
}

test('warranty-policy formats Arabic and English warranty labels accurately for dynamic days', () => {
  assert.equal(formatWarrantyDaysPhrase(1, 'ar'), 'يوم واحد');
  assert.equal(formatWarrantyDaysPhrase(2, 'ar'), 'يومين');
  assert.equal(formatWarrantyDaysPhrase(3, 'ar'), '3 أيام');
  assert.equal(formatWarrantyDaysPhrase(7, 'ar'), '7 أيام');
  assert.equal(formatWarrantyDaysPhrase(10, 'ar'), '10 أيام');
  assert.equal(formatWarrantyDaysPhrase(14, 'ar'), '14 يوماً');
  assert.equal(formatWarrantyDaysPhrase(30, 'ar'), '30 يوماً');

  assert.equal(formatWarrantyLabel(1, 'ar'), 'ضمان تجربة يوم واحد بالفاتورة');
  assert.equal(formatWarrantyLabel(7, 'ar'), 'ضمان تجربة 7 أيام بالفاتورة');
  assert.equal(formatWarrantyLabel(30, 'ar'), 'ضمان تجربة 30 يوماً بالفاتورة');
  assert.equal(formatWarrantyLabel(14, 'en'), '14-day warranty with invoice');
  assert.equal(formatCompactWarrantyLabel(7, 'ar'), 'ضمان تجربة 7 أيام');
  assert.equal(formatCompactWarrantyLabel(7, 'en'), '7-day seller warranty');
});

test('warranty-policy validates bounds (1..365) and resolves per-category overrides', () => {
  assert.equal(validateWarrantyDays(0).ok, false);
  assert.equal(validateWarrantyDays(-5).ok, false);
  assert.equal(validateWarrantyDays(366).ok, false);
  assert.equal(validateWarrantyDays(7.5).ok, false);
  assert.equal(validateWarrantyDays('').ok, false);
  assert.deepEqual(validateWarrantyDays('7'), { ok: true, days: 7, error: null });

  assert.equal(normalizeWarrantyDays(0), DEFAULT_WARRANTY_DAYS);
  assert.equal(normalizeWarrantyDays(500), 365);
  assert.equal(normalizeWarrantyDays(21), 21);

  const policy = normalizeSellerWarrantyPolicy({
    defaultWarrantyDays: 10,
    categoryWarrantyDays: {
      'كهرباء': 3,
      'محرك': 30,
      'تصنيف غير موجود': 15
    }
  }, ['محرك', 'كهرباء', 'عفشة']);

  assert.deepEqual(policy, {
    defaultWarrantyDays: 10,
    categoryWarrantyDays: {
      'كهرباء': 3,
      'محرك': 30
    }
  });
  assert.equal(resolveSellerWarrantyDaysForCategory(policy, 'كهرباء'), 3);
  assert.equal(resolveSellerWarrantyDaysForCategory(policy, 'محرك'), 30);
  assert.equal(resolveSellerWarrantyDaysForCategory(policy, 'عفشة'), 10);
  assert.equal(resolveSellerWarrantyDaysForCategory(policy, ''), 10);
  assert.deepEqual(normalizeCategoryWarrantyMap({ 'محرك': 0, 'عفشة': 7 }, ['محرك', 'عفشة']), { 'عفشة': 7 });
});

test('seller warranty settings API requires auth, validates input, persists settings, and supports audit-log fallback', async () => {
  const sellerId = '11111111-1111-4111-8111-111111111111';
  const adminClient = createMockAdminClient({
    sellerProfiles: [{ id: sellerId, seller_name: 'أحمد', store_name: 'متجر أحمد' }],
    missingWarrantyColumns: true
  });
  const { baseUrl, close } = await startTestServer({
    adminClient,
    claimsByToken: {
      'seller-token': { uid: sellerId, email: 'seller@example.com' }
    }
  });

  try {
    // Unauthenticated request rejected
    const unauthRes = await fetch(`${baseUrl}/api/seller/warranty-settings`);
    assert.equal(unauthRes.status, 401);

    // Default policy before save
    const initialRes = await fetch(`${baseUrl}/api/seller/warranty-settings`, {
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(initialRes.status, 200);
    const initialBody = await initialRes.json();
    assert.equal(initialBody.defaultWarrantyDays, 14);
    assert.deepEqual(initialBody.categoryWarrantyDays, {});

    // Invalid days rejected
    const badDaysRes = await fetch(`${baseUrl}/api/seller/warranty-settings`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer seller-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultWarrantyDays: 0, categoryWarrantyDays: {} })
    });
    assert.equal(badDaysRes.status, 400);

    // Unknown category rejected
    const badCatRes = await fetch(`${baseUrl}/api/seller/warranty-settings`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer seller-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultWarrantyDays: 14, categoryWarrantyDays: { 'غير_موجود': 5 } })
    });
    assert.equal(badCatRes.status, 400);

    // Valid save persists via fallback when migration 013 columns are absent
    const saveRes = await fetch(`${baseUrl}/api/seller/warranty-settings`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer seller-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defaultWarrantyDays: 7,
        categoryWarrantyDays: { 'كهرباء': 3, 'محرك': 30 }
      })
    });
    assert.equal(saveRes.status, 200);
    const saved = await saveRes.json();
    assert.equal(saved.defaultWarrantyDays, 7);
    assert.deepEqual(saved.categoryWarrantyDays, { 'كهرباء': 3, 'محرك': 30 });

    // Re-read returns persisted settings
    const reloadRes = await fetch(`${baseUrl}/api/seller/warranty-settings`, {
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(reloadRes.status, 200);
    const reloaded = await reloadRes.json();
    assert.deepEqual(reloaded, {
      defaultWarrantyDays: 7,
      categoryWarrantyDays: { 'كهرباء': 3, 'محرك': 30 }
    });
  } finally {
    await close();
  }
});

test('POST /api/seller/warranty-settings/apply updates seller listings by category or all with strict seller isolation', async () => {
  const sellerA = '11111111-1111-4111-8111-111111111111';
  const sellerB = '22222222-2222-4222-8222-222222222222';
  const adminClient = createMockAdminClient({
    sellerProfiles: [
      { id: sellerA, default_warranty_days: 14, category_warranty_days: {} },
      { id: sellerB, default_warranty_days: 14, category_warranty_days: {} }
    ],
    listings: [
      { id: 'l-a1', seller_id: sellerA, category: 'محرك', warranty_days: 14, return_terms: '' },
      { id: 'l-a2', seller_id: sellerA, category: 'كهرباء', warranty_days: 14, return_terms: '' },
      { id: 'l-a3', seller_id: sellerA, category: 'عفشة', warranty_days: 14, return_terms: '' },
      { id: 'l-b1', seller_id: sellerB, category: 'محرك', warranty_days: 14, return_terms: 'old' }
    ]
  });

  const { baseUrl, close } = await startTestServer({
    adminClient,
    claimsByToken: {
      'token-a': { uid: sellerA, email: 'a@example.com' }
    }
  });

  try {
    // Apply to a specific category ('كهرباء' -> 3 days)
    const catRes = await fetch(`${baseUrl}/api/seller/warranty-settings/apply`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'category', category: 'كهرباء', days: 3 })
    });
    assert.equal(catRes.status, 200);
    const catJson = await catRes.json();
    assert.equal(catJson.updatedCount, 1);
    assert.equal(adminClient.tables.listings.find(l => l.id === 'l-a2').warranty_days, 3);
    assert.equal(adminClient.tables.listings.find(l => l.id === 'l-a2').return_terms, 'ضمان تجربة 3 أيام بالفاتورة');
    assert.equal(adminClient.tables.listings.find(l => l.id === 'l-a1').warranty_days, 14);

    // Apply across ALL of seller A's listings with category overrides respected
    const allRes = await fetch(`${baseUrl}/api/seller/warranty-settings/apply`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scope: 'all',
        days: 7,
        useCategoryOverrides: true,
        categoryWarrantyDays: { 'محرك': 30, 'كهرباء': 3 }
      })
    });
    assert.equal(allRes.status, 200);
    const allJson = await allRes.json();
    assert.equal(allJson.updatedCount, 3);

    assert.equal(adminClient.tables.listings.find(l => l.id === 'l-a1').warranty_days, 30);
    assert.equal(adminClient.tables.listings.find(l => l.id === 'l-a1').return_terms, 'ضمان تجربة 30 يوماً بالفاتورة');
    assert.equal(adminClient.tables.listings.find(l => l.id === 'l-a2').warranty_days, 3);
    assert.equal(adminClient.tables.listings.find(l => l.id === 'l-a3').warranty_days, 7);
    assert.equal(adminClient.tables.listings.find(l => l.id === 'l-a3').return_terms, 'ضمان تجربة 7 أيام بالفاتورة');

    // Seller B's listing MUST remain untouched
    assert.equal(adminClient.tables.listings.find(l => l.id === 'l-b1').warranty_days, 14);
    assert.equal(adminClient.tables.listings.find(l => l.id === 'l-b1').return_terms, 'old');
  } finally {
    await close();
  }
});

test('listing_page card is concise with vertical seller separator, dynamic warranty badge, and no COD delivery badge', () => {
  const listingHtml = `${fs.readFileSync(path.join(ROOT, 'listing_page', 'code.html'), 'utf8')}\n${fs.readFileSync(path.join(ROOT, 'src', 'features', 'listings', 'listing-page.page.js'), 'utf8')}`;
  const productCardJs = fs.readFileSync(path.join(ROOT, 'src', 'features', 'listings', 'product-card.js'), 'utf8');
  const listingCombined = `${listingHtml}\n${productCardJs}`;
  assert.doesNotMatch(listingCombined, /شحن ومعاينة قبل الدفع/, 'listing_page must not render the COD shipping badge');
  assert.match(listingHtml, /import\s+\{\s*formatWarrantyLabel\s*\}\s+from\s+["']\/src\/features\/listings\/warranty-policy\.js["']/);
  assert.match(listingCombined, /data-warranty-badge/);
  assert.match(listingCombined, /data-seller-segment="true"/);
  assert.match(listingCombined, /lg:border-s\s+border-\[#E2E8F0\]\s+lg:ps-4/);

  const sellerAccountHtml = fs.readFileSync(path.join(ROOT, 'seller_account', 'code.html'), 'utf8');
  assert.match(sellerAccountHtml, /id="warranty-settings"/);
  assert.match(sellerAccountHtml, /id="warranty-default-days"/);
  assert.match(sellerAccountHtml, /id="warranty-category-select"/);
  assert.match(sellerAccountHtml, /id="warranty-apply-all-btn"/);

  const creationHtml = `${fs.readFileSync(path.join(ROOT, 'seller_product_creation', 'code.html'), 'utf8')}\n${fs.readFileSync(path.join(ROOT, 'src', 'features', 'seller', 'seller-product-creation.page.js'), 'utf8')}`;
  assert.match(creationHtml, /fetchSellerWarrantySettings/);
  assert.match(creationHtml, /resolveSellerWarrantyDaysForCategory/);
  assert.doesNotMatch(creationHtml, /توصيل داخل القاهرة الكبرى مع معاينة قبل الدفع/);
});
