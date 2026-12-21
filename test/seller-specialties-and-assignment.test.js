import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createApp } from '../server.js';
import {
  buildSellerSpecialtiesSearchText,
  doesSellerMatchCarDetails,
  formatSellerSpecialtiesSummary,
  getSellerSpecialtyEntries,
  normalizeSellerStockedVehicles
} from '../src/features/seller/seller-specialties.js';

const SUPER_ADMIN_UID = '11111111-1111-4111-8111-111111111111';
const SELLER_ID = '33333333-3333-4333-8333-333333333333';
const SUSPENDED_SELLER_ID = '44444444-4444-4444-8444-444444444444';
const REQUEST_ID = '66666666-6666-4666-8666-666666666666';

function createMockAdminClient(state) {
  const auditInserts = [];

  function makeQuery(table) {
    const filters = [];
    let pendingUpdate = null;

    const applyFilters = rows => rows.filter(row =>
      filters.every(fn => fn(row))
    );

    const exec = async () => {
      const tableRows = state[table] || [];
      if (pendingUpdate) {
        const matched = applyFilters(tableRows);
        for (const row of matched) Object.assign(row, pendingUpdate);
        return { data: matched, error: null };
      }
      return { data: applyFilters(tableRows), error: null };
    };

    const builder = {
      select() { return builder; },
      eq(col, val) {
        filters.push(row => row[col] === val);
        return builder;
      },
      order() { return builder; },
      limit() { return builder; },
      update(payload) {
        pendingUpdate = payload;
        return builder;
      },
      insert(payload) {
        const rows = Array.isArray(payload) ? payload : [payload];
        if (table === 'admin_audit_logs') {
          auditInserts.push(...rows);
        }
        return Promise.resolve({ data: rows, error: null });
      },
      async maybeSingle() {
        const res = await exec();
        return { data: res.data[0] || null, error: res.error };
      },
      async single() {
        const res = await exec();
        if (!res.data[0]) return { data: null, error: { code: 'PGRST116', message: 'Not found' } };
        return { data: res.data[0], error: null };
      },
      then(resolve, reject) {
        return exec().then(resolve, reject);
      }
    };
    return builder;
  }

  return {
    auditInserts,
    client: {
      from: table => makeQuery(table),
      auth: {
        admin: {
          async listUsers() {
            return { data: { users: [] }, error: null };
          }
        }
      }
    }
  };
}

test('normalizeSellerStockedVehicles validates canonical slugs, deduplicates, and auto-includes parent make', () => {
  const result = normalizeSellerStockedVehicles({
    stockedMakes: ['Toyota', 'toyota', 'not_a_real_brand', 'BMW'],
    stockedModels: {
      toyota: ['Corolla', 'corolla_e170', 'nonexistent_model'],
      nissan: ['sunny_n17'],
      fake_make: ['fake_model']
    }
  });

  assert.deepEqual(result.stockedMakes, ['toyota', 'bmw', 'nissan']);
  assert.ok(Array.isArray(result.stockedModels.toyota));
  assert.ok(result.stockedModels.toyota.includes('corolla_e170'));
  assert.deepEqual(result.stockedModels.nissan, ['sunny_n17']);
  assert.equal(result.stockedModels.fake_make, undefined);
  assert.equal(result.stockedModels.bmw, undefined);
});

test('seller specialty formatting, search tokens, and car_details matching work in Arabic and English', () => {
  const seller = {
    stockedMakes: ['toyota', 'nissan'],
    stockedModels: { toyota: ['corolla_e170', 'yaris'] }
  };

  const enEntries = getSellerSpecialtyEntries(seller, 'en');
  assert.equal(enEntries.length, 2);
  assert.equal(enEntries[0].makeEn, 'Toyota');
  assert.equal(enEntries[0].allModels, false);
  assert.equal(enEntries[1].makeEn, 'Nissan');
  assert.equal(enEntries[1].allModels, true);

  const summaryEn = formatSellerSpecialtiesSummary(seller, { lang: 'en', maxMakes: 3 });
  assert.match(summaryEn, /Toyota/);
  assert.match(summaryEn, /Nissan/);

  const summaryAr = formatSellerSpecialtiesSummary(seller, { lang: 'ar', maxMakes: 3 });
  assert.match(summaryAr, /تويوتا/);
  assert.match(summaryAr, /نيسان/);

  const searchText = buildSellerSpecialtiesSearchText(seller);
  assert.match(searchText, /Toyota/);
  assert.match(searchText, /تويوتا/);

  assert.equal(doesSellerMatchCarDetails(seller, 'تويوتا كورولا 2018'), true);
  assert.equal(doesSellerMatchCarDetails(seller, 'Nissan Sunny N17 2020'), true);
  assert.equal(doesSellerMatchCarDetails(seller, 'BMW 320i 2019'), false);
});

test('Admin API exposes seller stockedMakes/stockedModels and assigns/unassigns custom requests securely', async () => {
  const dbState = {
    admins: [{ user_id: SUPER_ADMIN_UID, email: 'o.saleh.se@gmail.com', role: 'super_admin' }],
    seller_profiles: [
      {
        id: SELLER_ID,
        store_name: 'Al-Fursan Auto',
        seller_name: 'Ahmed',
        phone: '01012345678',
        governorate: 'القاهرة',
        area: 'مدينة نصر',
        is_verified: true,
        is_suspended: false,
        stocked_makes: ['toyota', 'nissan'],
        stocked_models: { toyota: ['corolla_e170'] },
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z'
      },
      {
        id: SUSPENDED_SELLER_ID,
        store_name: 'Suspended Store',
        seller_name: 'Suspended',
        phone: '01099999999',
        is_verified: false,
        is_suspended: true,
        stocked_makes: [],
        stocked_models: {},
        created_at: '2026-01-01T00:00:00Z'
      }
    ],
    buyer_profiles: [],
    listings: [
      {
        id: '77777777-7777-4777-8777-777777777771',
        seller_id: SELLER_ID,
        make: 'toyota',
        model: 'corolla_e170',
        year: '2018',
        status: 'approved',
        is_available: true,
        created_at: '2026-01-02T00:00:00Z'
      },
      {
        id: '77777777-7777-4777-8777-777777777772',
        seller_id: SELLER_ID,
        make: 'nissan',
        model: 'sunny_n17',
        year: '2020',
        status: 'approved',
        is_available: true,
        created_at: '2026-01-03T00:00:00Z'
      }
    ],
    orders: [],
    custom_requests: [
      {
        id: REQUEST_ID,
        car_details: 'Toyota Corolla 2018',
        part_description: 'Front right headlamp OEM',
        whatsapp_phone: '+201012345678',
        status: 'pending',
        assigned_seller_id: null,
        assigned_at: null,
        assigned_by: null,
        seller_response_status: 'new',
        seller_response_note: null
      }
    ]
  };

  const mock = createMockAdminClient(dbState);
  const app = createApp({
    env: { SUPABASE_SECRET_KEY: 'test-secret-key' },
    logger: { log() {}, warn() {}, error() {} },
    getAdminClient: () => mock.client,
    verifyIdToken: async token => {
      if (token === 'admin-token') {
        return { uid: SUPER_ADMIN_UID, email: 'o.saleh.se@gmail.com' };
      }
      if (token === 'seller-token') {
        return { uid: SELLER_ID, email: '1012345678@phone-login.souqalasli.com' };
      }
      const err = new Error('invalid token');
      err.status = 401;
      throw err;
    }
  });

  const server = await new Promise(resolve => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // Static module served cleanly
    const moduleRes = await fetch(`${baseUrl}/src/features/seller/seller-specialties.js`);
    assert.equal(moduleRes.status, 200);

    // GET /api/admin/users dynamically derives stockedMakes, stockedModels & stockedVehicles from active listings
    const usersRes = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: 'Bearer admin-token' }
    });
    assert.equal(usersRes.status, 200);
    const usersJson = await usersRes.json();
    const fursan = usersJson.sellers.find(s => s.id === SELLER_ID);
    assert.ok(fursan.stockedMakes.includes('toyota'));
    assert.ok(fursan.stockedMakes.includes('nissan'));
    assert.deepEqual(fursan.stockedModels.toyota, ['corolla_e170']);
    assert.ok(Array.isArray(fursan.stockedVehicles));
    assert.equal(fursan.stockedVehicles.length, 2);

    // 401 without token
    const unauthRes = await fetch(`${baseUrl}/api/admin/custom-requests/${REQUEST_ID}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: SELLER_ID })
    });
    assert.equal(unauthRes.status, 401);

    // 403 for non-admin seller
    const forbiddenRes = await fetch(`${baseUrl}/api/admin/custom-requests/${REQUEST_ID}/assign`, {
      method: 'POST',
      headers: { Authorization: 'Bearer seller-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: SELLER_ID })
    });
    assert.equal(forbiddenRes.status, 403);

    // 400 invalid sellerId
    const badSellerRes = await fetch(`${baseUrl}/api/admin/custom-requests/${REQUEST_ID}/assign`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: 'not-a-uuid' })
    });
    assert.equal(badSellerRes.status, 400);

    // 400 suspended seller blocked
    const suspendedRes = await fetch(`${baseUrl}/api/admin/custom-requests/${REQUEST_ID}/assign`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: SUSPENDED_SELLER_ID })
    });
    assert.equal(suspendedRes.status, 400);

    // 200 assign to active seller + audit log
    const assignRes = await fetch(`${baseUrl}/api/admin/custom-requests/${REQUEST_ID}/assign`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: SELLER_ID })
    });
    assert.equal(assignRes.status, 200);
    const assignJson = await assignRes.json();
    assert.equal(assignJson.request.assigned_seller_id, SELLER_ID);
    assert.equal(assignJson.request.seller_response_status, 'new');
    assert.equal(assignJson.assignedSeller.storeName, 'Al-Fursan Auto');
    assert.ok(mock.auditInserts.some(a => a.action === 'request.assign' && a.target_id === REQUEST_ID));

    // Seller API: 401 without token
    const sellerUnauth = await fetch(`${baseUrl}/api/seller/custom-requests`);
    assert.equal(sellerUnauth.status, 401);

    // Seller API: assigned seller sees the assigned custom request immediately
    const sellerListRes = await fetch(`${baseUrl}/api/seller/custom-requests`, {
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(sellerListRes.status, 200);
    const sellerListJson = await sellerListRes.json();
    assert.equal(sellerListJson.requests.length, 1);
    assert.equal(sellerListJson.requests[0].id, REQUEST_ID);
    assert.equal(sellerListJson.requests[0].assigned_seller_id, SELLER_ID);

    // Seller API: assigned seller can respond with status + note
    const sellerRespondRes = await fetch(`${baseUrl}/api/seller/custom-requests/${REQUEST_ID}/respond`, {
      method: 'POST',
      headers: { Authorization: 'Bearer seller-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ responseStatus: 'available', responseNote: 'In stock, 4200 EGP' })
    });
    assert.equal(sellerRespondRes.status, 200);
    const sellerRespondJson = await sellerRespondRes.json();
    assert.equal(sellerRespondJson.request.seller_response_status, 'available');
    assert.equal(sellerRespondJson.request.status, 'contacted');
    assert.equal(sellerRespondJson.request.seller_response_note, 'In stock, 4200 EGP');

    // 200 unassign + audit log
    const unassignRes = await fetch(`${baseUrl}/api/admin/custom-requests/${REQUEST_ID}/assign`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: null })
    });
    assert.equal(unassignRes.status, 200);
    const unassignJson = await unassignRes.json();
    assert.equal(unassignJson.request.assigned_seller_id, null);
    assert.equal(unassignJson.assignedSeller, null);
    assert.ok(mock.auditInserts.some(a => a.action === 'request.unassign' && a.target_id === REQUEST_ID));

    // Seller API: unassigned seller no longer sees or can update the request
    const sellerEmptyRes = await fetch(`${baseUrl}/api/seller/custom-requests`, {
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(sellerEmptyRes.status, 200);
    const sellerEmptyJson = await sellerEmptyRes.json();
    assert.equal(sellerEmptyJson.requests.length, 0);

    const sellerRespondMissing = await fetch(`${baseUrl}/api/seller/custom-requests/${REQUEST_ID}/respond`, {
      method: 'POST',
      headers: { Authorization: 'Bearer seller-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ responseStatus: 'reviewing' })
    });
    assert.equal(sellerRespondMissing.status, 404);
  } finally {
    server.close();
  }
});

test('migration 011 enforces seller RLS scoping, update-protection trigger, and schema reload', async () => {
  const sql = await readFile(
    new URL('../supabase/migrations/011_seller_specialties_and_request_assignment.sql', import.meta.url),
    'utf8'
  );
  assert.match(sql, /ADD COLUMN IF NOT EXISTS stocked_makes TEXT\[\]/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS stocked_models JSONB/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS assigned_seller_id UUID/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.enforce_custom_request_update_rules/);
  assert.match(sql, /CREATE POLICY "custom_requests_assigned_seller_read"/);
  assert.match(sql, /CREATE POLICY "custom_requests_assigned_seller_update"/);
  assert.match(sql, /NOTIFY pgrst, 'reload schema';/);
});

test('seller dashboard separates assigned special requests into a sub-screen under Purchase Orders with conditional expand/collapse', async () => {
  const html = `${await readFile(
    new URL('../seller_dashboard/code.html', import.meta.url),
    'utf8'
  )}\n${await readFile(
    new URL('../src/features/seller/dashboard/orders-tab.js', import.meta.url),
    'utf8'
  )}`;

  // Separate view routing & CSS isolation
  assert.match(html, /rawSellerView === 'special_requests'[\s\S]*?'special_requests'/);
  assert.match(html, /html\[data-seller-page="orders"\] #seller-special-requests/);
  assert.match(html, /html\[data-seller-page="special_requests"\] #seller-orders/);
  assert.match(html, /html\[data-seller-page="special_requests"\] \.seller-products-section/);

  // Side nav sub-field under Purchase Orders starting collapsed
  assert.match(html, /id="orders-nav-group"/);
  assert.match(html, /id="orders-submenu"[^>]*class="[^"]*\bhidden\b/);
  assert.match(html, /data-seller-nav="special_requests"[^>]*href="\/seller_dashboard\?view=special_requests"/);

  // Submenu state rules: always collapsed when totalSpecial === 0, auto-expanded when newSpecialCount > 0
  assert.match(html, /function syncOrdersSubmenuState\(\)/);
  assert.match(html, /if \(totalSpecial === 0\)\s*\{[\s\S]*?shouldExpand = false;/);
  assert.match(html, /shouldExpand = newSpecialCount > 0 \|\| isViewingSpecial;/);
});

test('admin-dashboard passes a plain object body (never double-stringified) to custom request assignment API', async () => {
  const adminJs = await readFile(
    new URL('../src/features/admin/custom-requests.js', import.meta.url),
    'utf8'
  );
  assert.doesNotMatch(
    adminJs,
    /\/api\/admin\/custom-requests\/[^\n]+\/assign[\s\S]{0,120}JSON\.stringify/
  );
  assert.match(
    adminJs,
    /\/api\/admin\/custom-requests\/\$\{encodeURIComponent\(requestId\)\}\/assign[\s\S]{0,120}body:\s*\{\s*sellerId:\s*normalizedSellerId\s*\}/
  );
});

test('custom request assignment and seller responses persist via admin_audit_logs fallback when migration 011 columns are absent', async () => {
  const dbState = {
    admins: [{ user_id: SUPER_ADMIN_UID, email: 'o.saleh.se@gmail.com', role: 'super_admin' }],
    seller_profiles: [
      {
        id: SELLER_ID,
        store_name: 'Store',
        seller_name: 'Seller One',
        phone: '01012345678',
        is_verified: true,
        is_suspended: false,
        created_at: '2026-01-01T00:00:00Z'
      }
    ],
    custom_requests: [
      {
        id: REQUEST_ID,
        car_details: 'Fiat Tipo 2020',
        part_description: 'Front bumper OEM',
        whatsapp_phone: '+201012345678',
        status: 'pending',
        admin_notes: null,
        created_at: '2026-11-30T10:00:00Z',
        updated_at: '2026-11-30T10:00:00Z'
      }
    ],
    admin_audit_logs: []
  };

  function createPre011Client() {
    function makeQuery(table) {
      const filters = [];
      let pendingUpdate = null;
      let selectedCols = '*';

      const missingColErr = () => ({
        code: '42703',
        message: 'column custom_requests.assigned_seller_id does not exist'
      });

      const touches011Col = () => {
        if (table !== 'custom_requests') return false;
        if (String(selectedCols).includes('assigned_seller_id')) return true;
        if (pendingUpdate && Object.prototype.hasOwnProperty.call(pendingUpdate, 'assigned_seller_id')) return true;
        if (pendingUpdate && Object.prototype.hasOwnProperty.call(pendingUpdate, 'seller_response_status')) return true;
        return filters.some(f => f.col === 'assigned_seller_id');
      };

      const applyFilters = rows => rows.filter(row => filters.every(f => f.fn(row)));

      const exec = async () => {
        if (touches011Col()) {
          return { data: null, error: missingColErr() };
        }
        const tableRows = dbState[table] || [];
        if (pendingUpdate) {
          const matched = applyFilters(tableRows);
          for (const row of matched) Object.assign(row, pendingUpdate);
          return { data: matched.map(r => ({ ...r })), error: null };
        }
        return { data: applyFilters(tableRows).map(r => ({ ...r })), error: null };
      };

      const builder = {
        select(cols = '*') {
          selectedCols = cols;
          return builder;
        },
        eq(col, val) {
          filters.push({ col, fn: row => row[col] === val });
          return builder;
        },
        in(col, vals) {
          const set = new Set(vals);
          filters.push({ col, fn: row => set.has(row[col]) });
          return builder;
        },
        order() { return builder; },
        limit() { return builder; },
        update(payload) {
          pendingUpdate = payload;
          return builder;
        },
        insert(payload) {
          const rows = (Array.isArray(payload) ? payload : [payload]).map(row => ({
            created_at: new Date().toISOString(),
            ...row
          }));
          if (!dbState[table]) dbState[table] = [];
          dbState[table].push(...rows);
          return Promise.resolve({ data: rows, error: null });
        },
        async maybeSingle() {
          const res = await exec();
          if (res.error) return { data: null, error: res.error };
          return { data: res.data[0] || null, error: null };
        },
        async single() {
          const res = await exec();
          if (res.error) return { data: null, error: res.error };
          if (!res.data[0]) return { data: null, error: { code: 'PGRST116', message: 'Not found' } };
          return { data: res.data[0], error: null };
        },
        then(resolve, reject) {
          return exec().then(resolve, reject);
        }
      };
      return builder;
    }

    return { from: table => makeQuery(table) };
  }

  const client = createPre011Client();
  const app = createApp({
    env: { SUPABASE_SECRET_KEY: 'test-secret-key' },
    logger: { log() {}, warn() {}, error() {} },
    getAdminClient: () => client,
    verifyIdToken: async token => {
      if (token === 'admin-token') return { uid: SUPER_ADMIN_UID, email: 'o.saleh.se@gmail.com' };
      if (token === 'seller-token') return { uid: SELLER_ID, email: '1012345678@phone-login.souqalasli.com' };
      const err = new Error('invalid token');
      err.status = 401;
      throw err;
    }
  });

  const server = await new Promise(resolve => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Assign seller (hits 42703 fallback -> stores in admin_audit_logs)
    const assignRes = await fetch(`${baseUrl}/api/admin/custom-requests/${REQUEST_ID}/assign`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: SELLER_ID })
    });
    assert.equal(assignRes.status, 200);
    const assignJson = await assignRes.json();
    assert.equal(assignJson.request.assigned_seller_id, SELLER_ID);

    // 2. Save status & notes via POST /api/admin/custom-requests/:id — assignment persists
    const saveRes = await fetch(`${baseUrl}/api/admin/custom-requests/${REQUEST_ID}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'pending', adminNotes: 'Urgent request' })
    });
    assert.equal(saveRes.status, 200);
    const saveJson = await saveRes.json();
    assert.equal(saveJson.request.assigned_seller_id, SELLER_ID);
    assert.equal(saveJson.request.admin_notes, 'Urgent request');

    // 3. Refresh admin list via GET /api/admin/custom-requests — assignment still present
    const adminListRes = await fetch(`${baseUrl}/api/admin/custom-requests`, {
      headers: { Authorization: 'Bearer admin-token' }
    });
    assert.equal(adminListRes.status, 200);
    const adminListJson = await adminListRes.json();
    assert.equal(adminListJson.requests[0].assigned_seller_id, SELLER_ID);
    assert.equal(adminListJson.requests[0].seller_response_status, 'new');

    // 4. Seller logs in and sees the assigned request
    const sellerListRes = await fetch(`${baseUrl}/api/seller/custom-requests`, {
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(sellerListRes.status, 200);
    const sellerListJson = await sellerListRes.json();
    assert.equal(sellerListJson.requests.length, 1);
    assert.equal(sellerListJson.requests[0].id, REQUEST_ID);
    assert.equal(sellerListJson.requests[0].assigned_seller_id, SELLER_ID);

    // 5. Seller responds -> status updates and persists for both seller and admin
    const respondRes = await fetch(`${baseUrl}/api/seller/custom-requests/${REQUEST_ID}/respond`, {
      method: 'POST',
      headers: { Authorization: 'Bearer seller-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ responseStatus: 'available', responseNote: 'Ready at 3500 EGP' })
    });
    assert.equal(respondRes.status, 200);
    const respondJson = await respondRes.json();
    assert.equal(respondJson.request.seller_response_status, 'available');
    assert.equal(respondJson.request.status, 'contacted');

    const adminAfterRespond = await (await fetch(`${baseUrl}/api/admin/custom-requests`, {
      headers: { Authorization: 'Bearer admin-token' }
    })).json();
    assert.equal(adminAfterRespond.requests[0].seller_response_status, 'available');
    assert.equal(adminAfterRespond.requests[0].seller_response_note, 'Ready at 3500 EGP');

    // 6. Unassign -> seller no longer sees the request
    const unassignRes = await fetch(`${baseUrl}/api/admin/custom-requests/${REQUEST_ID}/assign`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: null })
    });
    assert.equal(unassignRes.status, 200);

    const sellerAfterUnassign = await (await fetch(`${baseUrl}/api/seller/custom-requests`, {
      headers: { Authorization: 'Bearer seller-token' }
    })).json();
    assert.equal(sellerAfterUnassign.requests.length, 0);
  } finally {
    server.close();
  }
});

test('Recent Admin Audit Log is inside Site Settings tab (not Overview) and seller dashboard scopes listings to own UID', async () => {
  const adminHtml = await readFile(new URL('../admin/code.html', import.meta.url), 'utf8');
  const overviewStart = adminHtml.indexOf('<section data-admin-panel="overview"');
  const settingsStart = adminHtml.indexOf('<section data-admin-panel="settings"');
  const nextPanelStart = adminHtml.indexOf('<section data-admin-panel="', settingsStart + 1);
  const overviewHtml = overviewStart >= 0 && settingsStart > overviewStart
    ? adminHtml.slice(overviewStart, settingsStart)
    : '';
  const settingsHtml = settingsStart >= 0
    ? adminHtml.slice(settingsStart, nextPanelStart === -1 ? adminHtml.length : nextPanelStart)
    : '';

  assert.ok(overviewHtml, 'overview panel should exist');
  assert.ok(settingsHtml, 'settings panel should exist');
  assert.doesNotMatch(overviewHtml, /Recent Admin Audit Log/);
  assert.doesNotMatch(overviewHtml, /id="audit-log-tbody"/);
  assert.match(settingsHtml, /Recent Admin Audit Log/);
  assert.match(settingsHtml, /id="audit-log-tbody"/);

  const sellerHtml = `${await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/dashboard/index.js', import.meta.url), 'utf8')}`;
  assert.doesNotMatch(sellerHtml, /fetchSellerListings\(seller\.uid,\s*isCurrentUserAdmin\)/);
  assert.match(sellerHtml, /fetchSellerListings\(seller\.uid,\s*false\)/);
});



