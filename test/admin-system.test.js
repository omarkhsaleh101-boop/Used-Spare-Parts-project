import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createApp, resolveCacheControl } from '../server.js';
import {
  SUPER_ADMIN_EMAIL,
  extractListingPhotoStoragePaths,
  resolveAdminAccess
} from '../src/shared/server/supabase-server.js';
import {
  ADMIN_CATEGORY_OPTIONS,
  ADMIN_MAX_BULK_ITEMS,
  buildAdminBulkTemplateCsv,
  buildAdminWhatsAppLink,
  buildOrdersCsv,
  buildPageWindow,
  computeAdminOverviewKpis,
  escapeCsvCell,
  formatAdminAuthError,
  isEmbeddedPreviewHost,
  normalizeWhatsAppDigits,
  paginateItems,
  parseAdminBulkCsv,
  resolveAdminCategoryValue,
  sanitizeListingPhotoUrls,
  sanitizeTrendingChips,
  validateAdminListingDraft,
  validateAdminLoginInput,
  validateAdminOtpRequest,
  validateAdminOtpVerify
} from '../src/features/admin/admin-helpers.js';

function startTestServer(app) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise(res => server.close(res))
      });
    });
    server.on('error', reject);
  });
}

function createMockAdminClient(state) {
  const storageRemovals = [];
  const authUpdates = [];
  const auditInserts = [];

  const createQueryBuilder = (tableName) => {
    let op = 'select';
    let payload = null;
    const filters = [];

    const execute = async () => {
      if (tableName === 'admin_audit_logs' && op === 'insert') {
        auditInserts.push(payload);
        return { data: payload, error: null };
      }

      if (tableName === 'seller_profiles') {
        const idFilter = filters.find(f => f.col === 'id');
        if (op === 'update') {
          for (const row of state.seller_profiles) {
            if (!idFilter || row.id === idFilter.val) Object.assign(row, payload);
          }
          return { data: null, error: null };
        }
        const matched = idFilter
          ? state.seller_profiles.filter(r => r.id === idFilter.val)
          : [...state.seller_profiles];
        return { data: matched, error: null };
      }

      if (tableName === 'buyer_profiles') {
        if (op === 'update') {
          const idFilter = filters.find(f => f.col === 'id');
          for (const row of state.buyer_profiles) {
            if (!idFilter || row.id === idFilter.val) Object.assign(row, payload);
          }
          return { data: null, error: null };
        }
        return { data: [...state.buyer_profiles], error: null };
      }

      if (tableName === 'listings') {
        const idFilter = filters.find(f => f.col === 'id');
        if (op === 'insert') {
          const rowsToInsert = Array.isArray(payload) ? payload : [payload];
          const inserted = rowsToInsert.map((item, idx) => ({
            id: item.id || `99999999-9999-4999-8999-${String(state.listings.length + idx + 1).padStart(12, '0')}`,
            created_at: item.created_at || '2026-11-27T10:00:00Z',
            ...item
          }));
          state.listings.push(...inserted);
          return { data: inserted, error: null };
        }
        if (op === 'delete') {
          state.listings = state.listings.filter(r => r.id !== idFilter?.val);
          return { data: null, error: null };
        }
        const matched = idFilter
          ? state.listings.filter(r => r.id === idFilter.val)
          : [...state.listings];
        return { data: matched, error: null };
      }

      if (tableName === 'orders') {
        return { data: [...state.orders], error: null };
      }

      if (tableName === 'admins') {
        if (op === 'upsert') {
          const idx = state.admins.findIndex(a => a.user_id === payload.user_id);
          const row = { created_at: '2026-11-26T12:00:00Z', ...payload };
          if (idx >= 0) state.admins[idx] = row;
          else state.admins.push(row);
          return { data: row, error: null };
        }
        if (op === 'delete') {
          const uidFilter = filters.find(f => f.col === 'user_id');
          state.admins = state.admins.filter(a => a.user_id !== uidFilter?.val);
          return { data: null, error: null };
        }
        let rows = [...state.admins];
        for (const f of filters) {
          rows = rows.filter(r => String(r[f.col] || '').toLowerCase() === String(f.val || '').toLowerCase());
        }
        return { data: rows, error: null };
      }

      return { data: [], error: null };
    };

    const builder = {
      select() { return builder; },
      insert(val) { op = 'insert'; payload = val; return builder; },
      update(val) { op = 'update'; payload = val; return builder; },
      upsert(val) { op = 'upsert'; payload = val; return builder; },
      delete() { op = 'delete'; return builder; },
      eq(col, val) { filters.push({ col, val }); return builder; },
      order() { return builder; },
      limit() { return builder; },
      async maybeSingle() {
        const res = await execute();
        const item = Array.isArray(res.data) ? (res.data[0] || null) : res.data;
        return { data: item, error: res.error };
      },
      async single() {
        const res = await execute();
        const item = Array.isArray(res.data) ? (res.data[0] || null) : res.data;
        return { data: item, error: res.error };
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      }
    };
    return builder;
  };

  return {
    storageRemovals,
    authUpdates,
    auditInserts,
    client: {
      from: (tableName) => createQueryBuilder(tableName),
      storage: {
        from: (bucket) => ({
          async remove(paths) {
            storageRemovals.push({ bucket, paths });
            return { data: paths, error: null };
          }
        })
      },
      auth: {
        admin: {
          async listUsers() {
            return { data: { users: [...state.authUsers] }, error: null };
          },
          async getUserById(id) {
            const user = state.authUsers.find(u => u.id === id) || null;
            return { data: { user }, error: null };
          },
          async updateUserById(id, attrs) {
            authUpdates.push({ id, attrs });
            const user = state.authUsers.find(u => u.id === id);
            if (user) {
              user.banned_until = attrs.ban_duration === 'none' ? null : '2099-01-01T00:00:00Z';
            }
            return { data: { user }, error: null };
          }
        }
      }
    }
  };
}

// ---------------------------------------------------------------------------
// 1. Pure Admin Helpers Unit Tests
// ---------------------------------------------------------------------------

test('escapeCsvCell and buildOrdersCsv neutralize formula injection and format totals', () => {
  assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"` );
  assert.equal(escapeCsvCell('+SUM(A1:A2)'), `'+SUM(A1:A2)`);
  assert.equal(escapeCsvCell('Normal, Part'), '"Normal, Part"');

  const csv = buildOrdersCsv([
    {
      order_number: 'ORD-1001',
      status: 'delivered',
      part_name: '=EvilPart',
      part_number: '45510-02200',
      quantity: 2,
      listing_price: 1500,
      buyer_name: 'Ahmed',
      buyer_contact: '01012345678',
      seller_name: 'Al-Fursan',
      created_at: '2026-11-26T10:00:00Z'
    }
  ]);
  assert.ok(csv.startsWith('\uFEFFOrder Number,Status'));
  assert.ok(csv.includes("'=EvilPart"));
  assert.ok(csv.includes('3000.00'));
});

test('WhatsApp link builder normalizes Egyptian & Arabic numerals into wa.me links', () => {
  assert.equal(normalizeWhatsAppDigits('010-1234-5678'), '201012345678');
  assert.equal(normalizeWhatsAppDigits('٠١١٢٣٤٥٦٧٨٩'), '201123456789');

  const link = buildAdminWhatsAppLink({
    requester_name: 'Omar',
    car_details: 'Toyota Corolla 2016',
    part_description: 'Power steering rack',
    whatsapp_phone: '01012345678'
  });
  assert.ok(link.startsWith('https://wa.me/201012345678?text='));
  assert.ok(decodeURIComponent(link).includes('Toyota Corolla 2016'));
  assert.ok(decodeURIComponent(link).includes('Power steering rack'));
});

test('computeAdminOverviewKpis and sanitizeTrendingChips compute accurate values', () => {
  const kpis = computeAdminOverviewKpis({
    listings: [
      { status: 'pending', is_available: true },
      { status: 'approved', is_available: true },
      { status: 'approved' },
      { status: 'approved', is_available: false },
      { status: 'rejected', is_available: true },
      { status: 'pending' }
    ],
    customRequests: [{ status: 'pending' }, { status: 'fulfilled' }],
    orders: [
      { status: 'delivered', listing_price: 2000, quantity: 2 },
      { status: 'cancelled', listing_price: 5000, quantity: 1 },
      { status: 'delivered', listing_price: 750, quantity: 1 }
    ],
    sellers: [{ id: 's1' }, { id: 's2' }],
    buyers: [{ id: 'b1' }]
  });
  assert.deepEqual(kpis, {
    pendingListings: 2,
    activeListings: 2,
    pendingRequests: 1,
    totalOrders: 3,
    deliveredGmv: 4750,
    totalSellers: 2,
    totalBuyers: 1
  });

  const chips = sanitizeTrendingChips(['  Part A ', 'part a', '', 'Part B']);
  assert.deepEqual(chips, ['Part A', 'Part B']);
});

test('extractListingPhotoStoragePaths extracts listing-photos paths safely and ignores external URLs', () => {
  const paths = extractListingPhotoStoragePaths([
    'https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/listing-photos/listings/u1/photo-1.jpg',
    'https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/listing-photos/listings/u1/../escape.jpg',
    'https://example.com/external.jpg',
    'not-a-url'
  ]);
  assert.deepEqual(paths, ['listings/u1/photo-1.jpg']);
});

test('resolveAdminAccess identifies super_admin, delegated admins, and rejects regular/anonymous users', async () => {
  const mock = createMockAdminClient({
    admins: [{ user_id: '22222222-2222-4222-8222-222222222222', email: 'ops@souqalasli.com', role: 'admin' }],
    seller_profiles: [],
    buyer_profiles: [],
    listings: [],
    orders: [],
    authUsers: []
  });

  const superRes = await resolveAdminAccess(
    { uid: '11111111-1111-4111-8111-111111111111', email: SUPER_ADMIN_EMAIL, isAnonymous: false },
    { adminClient: mock.client }
  );
  assert.deepEqual(superRes, { isAdmin: true, role: 'super_admin', email: SUPER_ADMIN_EMAIL });

  const adminRes = await resolveAdminAccess(
    { uid: '22222222-2222-4222-8222-222222222222', email: 'ops@souqalasli.com', isAnonymous: false },
    { adminClient: mock.client }
  );
  assert.deepEqual(adminRes, { isAdmin: true, role: 'admin', email: 'ops@souqalasli.com' });

  const regularRes = await resolveAdminAccess(
    { uid: '33333333-3333-4333-8333-333333333333', email: 'buyer@example.com', isAnonymous: false },
    { adminClient: mock.client }
  );
  assert.equal(regularRes.isAdmin, false);

  const anonRes = await resolveAdminAccess(
    { uid: '44444444-4444-4444-8444-444444444444', email: SUPER_ADMIN_EMAIL, isAnonymous: true },
    { adminClient: mock.client }
  );
  assert.equal(anonRes.isAdmin, false);
});

// ---------------------------------------------------------------------------
// 2. Express /api/admin/* Authorization & Mutation Integration Tests
// ---------------------------------------------------------------------------

test('/api/admin/* endpoints enforce JWT auth, admin role, super_admin team control, suspension, and photo cleanup', async () => {
  const SUPER_ID = '11111111-1111-4111-8111-111111111111';
  const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
  const SELLER_ID = '33333333-3333-4333-8333-333333333333';
  const BUYER_ID = '44444444-4444-4444-8444-444444444444';
  const TEAMMATE_ID = '55555555-5555-4555-8555-555555555555';
  const LISTING_ID = '66666666-6666-4666-8666-666666666666';

  const dbState = {
    seller_profiles: [
      { id: SELLER_ID, seller_name: 'Hossam', store_name: 'Al-Fursan Auto', phone: '01012345678', is_verified: true, is_suspended: false }
    ],
    buyer_profiles: [
      { id: BUYER_ID, buyer_name: 'Karim', phone: '01199887766', is_suspended: false }
    ],
    listings: [
      {
        id: LISTING_ID,
        seller_id: SELLER_ID,
        part_name: 'Toyota Corolla Steering Rack',
        status: 'pending',
        photo_urls: [
          'https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/listing-photos/listings/seller1/a.jpg'
        ]
      }
    ],
    orders: [
      { id: '77777777-7777-4777-8777-777777777777', buyer_id: BUYER_ID, seller_id: SELLER_ID, status: 'delivered' }
    ],
    admins: [
      { user_id: ADMIN_ID, email: 'ops@souqalasli.com', role: 'admin', created_at: '2026-11-20T00:00:00Z' }
    ],
    authUsers: [
      { id: SUPER_ID, email: SUPER_ADMIN_EMAIL, banned_until: null },
      { id: ADMIN_ID, email: 'ops@souqalasli.com', banned_until: null },
      { id: SELLER_ID, email: '1012345678@phone-login.souqalasli.com', banned_until: null },
      { id: BUYER_ID, email: '1199887766@buyer-login.souqalasli.com', banned_until: null },
      { id: TEAMMATE_ID, email: 'newadmin@souqalasli.com', banned_until: null }
    ]
  };

  const mock = createMockAdminClient(dbState);
  const tokens = {
    'super-token': { uid: SUPER_ID, email: SUPER_ADMIN_EMAIL, isAnonymous: false },
    'admin-token': { uid: ADMIN_ID, email: 'ops@souqalasli.com', isAnonymous: false },
    'seller-token': { uid: SELLER_ID, email: '1012345678@phone-login.souqalasli.com', isAnonymous: false }
  };

  const otpCalls = [];
  const app = createApp({
    env: { SUPABASE_SECRET_KEY: 'test-secret-key' },
    logger: { error() {}, warn() {}, info() {} },
    verifyIdToken: async (token) => {
      if (tokens[token]) return tokens[token];
      const err = new Error('Invalid token');
      err.status = 401;
      throw err;
    },
    getAdminClient: () => mock.client,
    sendAdminOtp: async (email, opts) => {
      otpCalls.push({ email, createUser: opts?.createUser, redirectTo: opts?.redirectTo });
      return { sent: true, email };
    }
  });

  const { baseUrl, close } = await startTestServer(app);
  try {
    // 0. POST /api/admin/auth/send-otp guards comma typos, strangers, and allows authorized admins
    const commaOtp = await fetch(`${baseUrl}/api/admin/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'o,saleh.se@gmail.com' })
    });
    assert.equal(commaOtp.status, 400);
    assert.match((await commaOtp.json()).error, /comma/i);

    const strangerOtp = await fetch(`${baseUrl}/api/admin/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'random-stranger@example.com' })
    });
    assert.equal(strangerOtp.status, 403);
    assert.equal(otpCalls.length, 0);

    const superOtp = await fetch(`${baseUrl}/api/admin/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: SUPER_ADMIN_EMAIL })
    });
    assert.equal(superOtp.status, 200);
    assert.equal(otpCalls.length, 1);
    assert.equal(otpCalls[0].email, SUPER_ADMIN_EMAIL);
    assert.equal(otpCalls[0].createUser, true);

    const delegatedOtp = await fetch(`${baseUrl}/api/admin/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ops@souqalasli.com' })
    });
    assert.equal(delegatedOtp.status, 200);
    assert.equal(otpCalls.length, 2);

    // 1. Unauthenticated -> 401
    const unauthMe = await fetch(`${baseUrl}/api/admin/me`);
    assert.equal(unauthMe.status, 401);

    // 2. Non-admin -> /api/admin/me returns { isAdmin: false }, /api/admin/users returns 403
    const sellerMe = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(sellerMe.status, 200);
    assert.equal((await sellerMe.json()).isAdmin, false);

    const sellerUsers = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(sellerUsers.status, 403);

    // 3. Super admin -> /api/admin/me and /api/admin/users succeed
    const superMe = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: 'Bearer super-token' }
    });
    assert.equal(superMe.status, 200);
    const superMeJson = await superMe.json();
    assert.equal(superMeJson.isAdmin, true);
    assert.equal(superMeJson.role, 'super_admin');

    const usersRes = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: 'Bearer admin-token' }
    });
    assert.equal(usersRes.status, 200);
    const usersJson = await usersRes.json();
    assert.equal(usersJson.sellers.length, 1);
    assert.equal(usersJson.sellers[0].listingCount, 1);
    assert.equal(usersJson.buyers[0].orderCount, 1);

    // 4. Suspend seller + verify auth ban, DB flag, and audit log
    const suspendSelf = await fetch(`${baseUrl}/api/admin/users/${ADMIN_ID}/suspend`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ suspended: true })
    });
    assert.equal(suspendSelf.status, 400);

    const suspendSuper = await fetch(`${baseUrl}/api/admin/users/${SUPER_ID}/suspend`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ suspended: true })
    });
    assert.equal(suspendSuper.status, 403);

    const suspendSeller = await fetch(`${baseUrl}/api/admin/users/${SELLER_ID}/suspend`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ suspended: true, accountType: 'seller' })
    });
    assert.equal(suspendSeller.status, 200);
    assert.equal(dbState.seller_profiles[0].is_suspended, true);
    assert.equal(mock.authUpdates[0].attrs.ban_duration, '876000h');
    assert.ok(mock.auditInserts.some(a => a.action === 'user.suspend' && a.target_id === SELLER_ID));

    // 4b. Verify / Unverify seller via /api/admin/sellers/:sellerId/verify
    const unauthVerify = await fetch(`${baseUrl}/api/admin/sellers/${SELLER_ID}/verify`, {
      method: 'POST',
      headers: { Authorization: 'Bearer seller-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ verified: true })
    });
    assert.equal(unauthVerify.status, 403);

    const missingVerify = await fetch(`${baseUrl}/api/admin/sellers/88888888-8888-4888-8888-888888888888/verify`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ verified: true })
    });
    assert.equal(missingVerify.status, 404);

    const verifyRes = await fetch(`${baseUrl}/api/admin/sellers/${SELLER_ID}/verify`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ verified: false })
    });
    assert.equal(verifyRes.status, 200);
    assert.equal(dbState.seller_profiles[0].is_verified, false);
    assert.ok(mock.auditInserts.some(a => a.action === 'seller.unverify' && a.target_id === SELLER_ID));

    const reVerifyRes = await fetch(`${baseUrl}/api/admin/sellers/${SELLER_ID}/verify`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ verified: true })
    });
    assert.equal(reVerifyRes.status, 200);
    assert.equal(dbState.seller_profiles[0].is_verified, true);
    assert.ok(mock.auditInserts.some(a => a.action === 'seller.verify' && a.target_id === SELLER_ID));

    // 5. Team management: regular admin blocked (403); super_admin can add & remove
    const regularTeam = await fetch(`${baseUrl}/api/admin/team`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add', email: 'newadmin@souqalasli.com' })
    });
    assert.equal(regularTeam.status, 403);

    const addTeam = await fetch(`${baseUrl}/api/admin/team`, {
      method: 'POST',
      headers: { Authorization: 'Bearer super-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add', email: 'newadmin@souqalasli.com' })
    });
    assert.equal(addTeam.status, 200);
    assert.ok(dbState.admins.some(a => a.email === 'newadmin@souqalasli.com'));
    assert.ok(mock.auditInserts.some(a => a.action === 'admin.grant'));

    const removeTeam = await fetch(`${baseUrl}/api/admin/team`, {
      method: 'POST',
      headers: { Authorization: 'Bearer super-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'remove', email: 'newadmin@souqalasli.com' })
    });
    assert.equal(removeTeam.status, 200);
    assert.ok(!dbState.admins.some(a => a.email === 'newadmin@souqalasli.com'));
    assert.ok(mock.auditInserts.some(a => a.action === 'admin.revoke'));

    // 6. Delete listing: removes storage photo, deletes row, logs audit entry
    const delListing = await fetch(`${baseUrl}/api/admin/listings/${LISTING_ID}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer admin-token' }
    });
    assert.equal(delListing.status, 200);
    const delJson = await delListing.json();
    assert.equal(delJson.deleted, true);
    assert.equal(delJson.removedPhotosCount, 1);
    assert.equal(dbState.listings.length, 0);
    assert.deepEqual(mock.storageRemovals[0], {
      bucket: 'listing-photos',
      paths: ['listings/seller1/a.jpg']
    });
    assert.ok(mock.auditInserts.some(a => a.action === 'listing.delete' && a.target_id === LISTING_ID));

    // 6b. Super-admin single & bulk listing upload on behalf of sellers
    const regularSingleCreate = await fetch(`${baseUrl}/api/admin/listings`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerId: SELLER_ID,
        part_name: 'Regular Admin Should Be Blocked',
        price: 1500,
        quantity: 2,
        category: 'Brakes'
      })
    });
    assert.equal(regularSingleCreate.status, 403);

    const regularBulkCreate = await fetch(`${baseUrl}/api/admin/listings/bulk`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerId: SELLER_ID,
        items: [{ part_name: 'Blocked Bulk', price: 900, quantity: 1 }]
      })
    });
    assert.equal(regularBulkCreate.status, 403);

    const badSellerUuid = await fetch(`${baseUrl}/api/admin/listings`, {
      method: 'POST',
      headers: { Authorization: 'Bearer super-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerId: 'not-a-uuid',
        part_name: 'Front Bumper',
        price: 2500
      })
    });
    assert.equal(badSellerUuid.status, 400);

    const missingSeller = await fetch(`${baseUrl}/api/admin/listings`, {
      method: 'POST',
      headers: { Authorization: 'Bearer super-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerId: '88888888-8888-4888-8888-888888888888',
        part_name: 'Front Bumper',
        price: 2500
      })
    });
    assert.equal(missingSeller.status, 404);

    const singleCreate = await fetch(`${baseUrl}/api/admin/listings`, {
      method: 'POST',
      headers: { Authorization: 'Bearer super-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerId: SELLER_ID,
        part_name: 'Toyota Corolla Front Brake Caliper',
        part_number: '47730-02400',
        category: 'Brakes',
        make: 'Toyota',
        model: 'Corolla',
        year: 2018,
        condition: 'used',
        price: 3400,
        quantity: 3,
        status: 'approved',
        photo_urls: ['https://example.com/caliper.jpg', 'javascript:alert(1)']
      })
    });
    assert.equal(singleCreate.status, 201);
    const singleCreateJson = await singleCreate.json();
    assert.equal(singleCreateJson.listing.seller_id, SELLER_ID);
    assert.equal(singleCreateJson.listing.seller_profile_id, SELLER_ID);
    assert.equal(singleCreateJson.listing.seller_name, 'Al-Fursan Auto');
    assert.equal(singleCreateJson.listing.seller_contact, '01012345678');
    assert.equal(singleCreateJson.listing.status, 'approved');
    assert.deepEqual(singleCreateJson.listing.photo_urls, ['https://example.com/caliper.jpg']);
    assert.ok(mock.auditInserts.some(a => a.action === 'listing.admin_create' && a.target_id === singleCreateJson.listing.id));

    const oversizedBulk = await fetch(`${baseUrl}/api/admin/listings/bulk`, {
      method: 'POST',
      headers: { Authorization: 'Bearer super-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerId: SELLER_ID,
        items: Array.from({ length: ADMIN_MAX_BULK_ITEMS + 1 }, (_, i) => ({
          part_name: `Part ${i}`,
          price: 100
        }))
      })
    });
    assert.equal(oversizedBulk.status, 400);

    const bulkCreate = await fetch(`${baseUrl}/api/admin/listings/bulk`, {
      method: 'POST',
      headers: { Authorization: 'Bearer super-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerId: SELLER_ID,
        defaultStatus: 'approved',
        items: [
          { part_name: 'Hyundai Elantra Alternator', price: 4200, quantity: 2, category: 'Electrical', make: 'Hyundai', model: 'Elantra', year: 2019 },
          { part_name: 'Kia Cerato Radiator', price: 2900, quantity: 1, category: 'Cooling & A/C', make: 'Kia', model: 'Cerato', year: 2017 },
          { part_name: 'X', price: -50, quantity: 1 }
        ]
      })
    });
    assert.equal(bulkCreate.status, 201);
    const bulkCreateJson = await bulkCreate.json();
    assert.equal(bulkCreateJson.importedCount, 2);
    assert.equal(bulkCreateJson.skippedCount, 1);
    assert.equal(bulkCreateJson.errors.length, 1);
    assert.equal(bulkCreateJson.listings.length, 2);
    assert.ok(mock.auditInserts.some(a => a.action === 'listing.admin_bulk_import' && a.target_id === SELLER_ID));

    // 7. /admin route & /robots.txt (independent Admin Sign-In screen, strictly English LTR)
    const adminPageRes = await fetch(`${baseUrl}/admin`);
    assert.equal(adminPageRes.status, 200);
    assert.equal(adminPageRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    const adminHtml = await adminPageRes.text();
    assert.match(adminHtml, /<html dir="ltr" lang="en">/);
    assert.doesNotMatch(adminHtml, /seller-locale\.js/);
    assert.doesNotMatch(adminHtml, /[\u0600-\u06FF]/);
    assert.match(adminHtml, /href="\/app\.css"/);
    assert.match(adminHtml, /id="admin-login-screen"/);
    assert.match(adminHtml, /id="admin-login-form"/);
    assert.match(adminHtml, /id="admin-otp-form"/);
    assert.match(adminHtml, /id="admin-google-signin-btn"/);
    assert.match(adminHtml, /id="admin-access-denied-panel"/);
    assert.match(adminHtml, /id="admin-workspace-shell"/);
    assert.match(adminHtml, /data-admin-panel="sellers"/);
    assert.match(adminHtml, /data-admin-panel="buyers"/);
    assert.doesNotMatch(adminHtml, /data-admin-panel="users"/);
    assert.match(adminHtml, /id="admin-listings-pagination"/);
    assert.match(adminHtml, /id="admin-sellers-pagination"/);
    assert.match(adminHtml, /id="admin-buyers-pagination"/);
    assert.match(adminHtml, /id="listings-seller-filter"/);
    assert.match(adminHtml, /id="open-admin-upload-btn"/);
    assert.match(adminHtml, /id="admin-upload-dialog"/);
    assert.match(adminHtml, /id="admin-single-upload-form"/);
    assert.match(adminHtml, /id="admin-bulk-upload-form"/);
    assert.doesNotMatch(adminHtml, /id="admin-login-error"[^>]*\bflex\b/);
    assert.doesNotMatch(adminHtml, /id="admin-login-screen"[^>]*\blg:grid\b/);

    const adminJs = await readFile(new URL('../src/features/admin/admin-dashboard.js', import.meta.url), 'utf8');
    assert.doesNotMatch(adminJs, /location\.(replace|assign)\(['"]\/login/);
    assert.match(adminJs, /from ['"]\/src\/features\/admin\/admin-helpers\.js['"]/);
    assert.equal(resolveCacheControl('/src/features/admin/admin-dashboard.js'), 'no-cache');
    assert.equal(resolveCacheControl('/src/features/admin/admin-helpers.js'), 'no-cache');

    const robotsRes = await fetch(`${baseUrl}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    const robotsTxt = await robotsRes.text();
    assert.match(robotsTxt, /Disallow:\s*\/admin/);
  } finally {
    await close();
  }
});

test('validateAdminLoginInput, OTP validators, preview detection, and formatAdminAuthError enforce safe English admin sign-in UX', () => {
  assert.equal(validateAdminLoginInput({ email: 'not-an-email', password: 'secretpassword' }).ok, false);
  assert.equal(validateAdminLoginInput({ email: 'admin@souqalasli.com', password: '123' }).ok, false);
  const valid = validateAdminLoginInput({ email: '  O.Saleh.SE@Gmail.com ', password: 'strongpassword' });
  assert.equal(valid.ok, true);
  assert.equal(valid.email, 'o.saleh.se@gmail.com');

  assert.equal(validateAdminOtpRequest({ email: 'bad' }).ok, false);
  const commaCheck = validateAdminOtpRequest({ email: 'o,saleh.se@gmail.com' });
  assert.equal(commaCheck.ok, false);
  assert.match(commaCheck.error, /comma/i);
  assert.deepEqual(validateAdminOtpRequest({ email: ' O.Saleh.SE@Gmail.com ' }), {
    ok: true,
    email: 'o.saleh.se@gmail.com'
  });

  assert.equal(validateAdminOtpVerify({ email: 'o.saleh.se@gmail.com', token: '123' }).ok, false);
  assert.equal(validateAdminOtpVerify({ email: 'o.saleh.se@gmail.com', token: 'abcdef' }).ok, false);
  assert.deepEqual(validateAdminOtpVerify({ email: 'o.saleh.se@gmail.com', token: ' 123 456 ' }), {
    ok: true,
    email: 'o.saleh.se@gmail.com',
    token: '123456'
  });

  assert.equal(isEmbeddedPreviewHost('ais-dev-abc123.us-west2.run.app', false), true);
  assert.equal(isEmbeddedPreviewHost('spare-souq.ai.studio', false), false);
  assert.equal(isEmbeddedPreviewHost('localhost', false), false);

  assert.equal(formatAdminAuthError({ message: 'Invalid login credentials' }), 'Invalid email or password.');
  assert.equal(formatAdminAuthError({ code: 'auth/popup-blocked', message: 'popup blocked' }), 'Your browser blocked the Google sign-in window. Please allow popups and try again.');
  assert.equal(formatAdminAuthError({ code: 'auth/popup-closed-by-user', message: 'popup closed' }), 'Google sign-in was cancelled before completion.');
  assert.match(formatAdminAuthError({ code: 'auth/popup-closed-by-user', message: 'popup closed' }, { embeddedPreview: true }), /403|Email Code/i);
  assert.equal(formatAdminAuthError({ message: 'Signups not allowed for otp' }), 'No administrator account was found for that email address.');
  assert.equal(formatAdminAuthError({ message: 'Token has expired or is invalid' }), 'That verification code has expired. Request a new code and try again.');
  assert.equal(formatAdminAuthError({ status: 429, message: 'rate limit exceeded' }), 'Too many sign-in attempts. Please wait a moment and try again.');
  assert.equal(formatAdminAuthError({ message: 'internal postgres syntax error xyz' }), 'Unable to sign in. Please verify your credentials and try again.');
});

test('paginateItems and buildPageWindow clamp pages and generate compact windows', () => {
  const items = Array.from({ length: 45 }, (_, i) => i + 1);
  const page2 = paginateItems(items, 2, 20);
  assert.equal(page2.currentPage, 2);
  assert.equal(page2.totalPages, 3);
  assert.equal(page2.startItem, 21);
  assert.equal(page2.endItem, 40);
  assert.equal(page2.hasPrev, true);
  assert.equal(page2.hasNext, true);
  assert.equal(page2.items.length, 20);
  assert.equal(page2.items[0], 21);

  const clampedHigh = paginateItems(items, 99, 20);
  assert.equal(clampedHigh.currentPage, 3);
  assert.equal(clampedHigh.startItem, 41);
  assert.equal(clampedHigh.endItem, 45);
  assert.equal(clampedHigh.hasNext, false);
  assert.equal(clampedHigh.items.length, 5);

  const empty = paginateItems([], 3, 20);
  assert.equal(empty.currentPage, 1);
  assert.equal(empty.totalPages, 1);
  assert.equal(empty.startItem, 0);
  assert.equal(empty.endItem, 0);

  assert.deepEqual(buildPageWindow(1, 5, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(buildPageWindow(6, 12, 5), [1, 'ellipsis', 4, 5, 6, 7, 8, 'ellipsis', 12]);
  assert.deepEqual(buildPageWindow(1, 12, 5), [1, 2, 3, 4, 5, 'ellipsis', 12]);
  assert.deepEqual(buildPageWindow(12, 12, 5), [1, 'ellipsis', 8, 9, 10, 11, 12]);
});

test('admin upload helpers resolve categories, sanitize photo URLs, validate drafts, and parse CSV/TSV', () => {
  const brakesKey = ADMIN_CATEGORY_OPTIONS.find(o => o.label === 'Brakes').value;
  assert.equal(resolveAdminCategoryValue('Brakes'), brakesKey);
  assert.equal(resolveAdminCategoryValue(brakesKey), brakesKey);

  const cleanPhotos = sanitizeListingPhotoUrls([
    'https://cdn.example.com/1.jpg',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'data:image/jpeg;base64,AAAA',
    'https://cdn.example.com/1.jpg',
    'https://cdn.example.com/2.jpg',
    'https://cdn.example.com/3.jpg',
    'https://cdn.example.com/4.jpg',
    'https://cdn.example.com/5.jpg'
  ]);
  assert.equal(cleanPhotos.length, 5);
  assert.ok(!cleanPhotos.some(u => u.startsWith('javascript:') || u.startsWith('data:text/html')));

  const badDraft = validateAdminListingDraft({ part_name: '', price: -5 });
  assert.equal(badDraft.ok, false);
  assert.match(badDraft.error, /Part name/i);

  const missingModel = validateAdminListingDraft({ part_name: 'AC Compressor', make: 'Toyota', model: '' });
  assert.equal(missingModel.ok, false);
  assert.match(missingModel.error, /model/i);

  const goodDraft = validateAdminListingDraft(
    {
      part_name: 'Corolla AC Compressor',
      price: '3,250',
      quantity: 4,
      category: 'Air Conditioning',
      condition: 'new',
      make: 'Toyota',
      model: 'Corolla',
      year: '2020'
    },
    { defaultStatus: 'approved' }
  );
  assert.equal(goodDraft.ok, true);
  assert.equal(goodDraft.listing.price, 3250);
  assert.equal(goodDraft.listing.quantity, 4);
  assert.equal(goodDraft.listing.status, 'approved');
  assert.equal(goodDraft.listing.condition, 'new');
  assert.equal(goodDraft.listing.year, '2020');

  const templateCsv = buildAdminBulkTemplateCsv();
  const parsedTemplate = parseAdminBulkCsv(templateCsv, { defaultStatus: 'approved' });
  assert.equal(parsedTemplate.validItems.length, 2);
  assert.equal(parsedTemplate.errors.length, 0);

  const tsvInput = [
    'Name\tPrice\tQty\tCategory\tMake\tModel\tYear\tPhotoUrl',
    'Steering Rack\t4500\t2\tSteering\tToyota\tCorolla\t2016\thttps://example.com/a.jpg|https://example.com/b.jpg',
    'Bad Row\t-10\t1\tBrakes\tKia\tCerato\t2018\t'
  ].join('\n');
  const parsedTsv = parseAdminBulkCsv(tsvInput, { defaultStatus: 'pending' });
  assert.equal(parsedTsv.validItems.length, 1);
  assert.equal(parsedTsv.validItems[0].draft.status, 'pending');
  assert.deepEqual(parsedTsv.validItems[0].draft.photoUrls, ['https://example.com/a.jpg', 'https://example.com/b.jpg']);
  assert.equal(parsedTsv.errors.length, 1);
  assert.equal(parsedTsv.errors[0].rowNumber, 3);

  const missingHeaders = parseAdminBulkCsv('foo,bar\n1,2');
  assert.equal(missingHeaders.validItems.length, 0);
  assert.equal(missingHeaders.errors.length, 1);
});

// ---------------------------------------------------------------------------
// 3. Database Migration 007_admin_control_center.sql Contract Checks
// ---------------------------------------------------------------------------

test('007_admin_control_center.sql defines required columns, singleton settings, audit logs, triggers, grants, and RLS', async () => {
  const sql = await readFile(new URL('../supabase/migrations/007_admin_control_center.sql', import.meta.url), 'utf8');

  // New columns
  assert.match(sql, /ALTER TABLE public\.listings\s+ADD COLUMN IF NOT EXISTS rejection_reason TEXT/i);
  assert.match(sql, /ALTER TABLE public\.seller_profiles\s+ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT false/i);
  assert.match(sql, /ALTER TABLE public\.seller_profiles\s+ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT false/i);
  assert.match(sql, /ALTER TABLE public\.buyer_profiles\s+ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT false/i);
  assert.match(sql, /ALTER TABLE public\.custom_requests\s+ADD COLUMN IF NOT EXISTS admin_notes TEXT/i);

  // Singleton platform_settings + seed
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.platform_settings/i);
  assert.match(sql, /id\s+INTEGER PRIMARY KEY DEFAULT 1 CHECK \(id = 1\)/i);
  assert.match(sql, /banner_enabled\s+BOOLEAN NOT NULL DEFAULT false/i);
  assert.match(sql, /auto_approve_listings\s+BOOLEAN NOT NULL DEFAULT false/i);
  assert.match(sql, /maintenance_mode\s+BOOLEAN NOT NULL DEFAULT false/i);
  assert.match(sql, /trending_chips\s+JSONB NOT NULL DEFAULT/i);
  assert.match(sql, /INSERT INTO public\.platform_settings \(id\)\s+VALUES \(1\)\s+ON CONFLICT \(id\) DO NOTHING/i);

  // admin_audit_logs
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.admin_audit_logs/i);
  assert.match(sql, /admin_email\s+TEXT NOT NULL DEFAULT ''/i);

  // Trigger preserves security guards & enforces auto_approve + suspended seller block
  assert.match(sql, /souq\.allow_reserved_qty_update/);
  assert.match(sql, /OLD\.status = 'rejected'/);
  assert.match(sql, /sp\.is_suspended/);
  assert.match(sql, /ps\.auto_approve_listings/);

  // Explicit grants & RLS enabled
  assert.match(sql, /GRANT SELECT ON TABLE public\.platform_settings TO anon, authenticated/i);
  assert.match(sql, /GRANT UPDATE, INSERT ON TABLE public\.platform_settings TO authenticated/i);
  assert.match(sql, /GRANT SELECT, INSERT ON TABLE public\.admin_audit_logs TO authenticated/i);
  assert.match(sql, /ALTER TABLE public\.platform_settings ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /ALTER TABLE public\.admin_audit_logs ENABLE ROW LEVEL SECURITY/i);
});

test('storefront and merchant pages do not expose an Admin Panel button or /admin link', async () => {
  const files = [
    '../home_page/code.html',
    '../listing_page/code.html',
    '../src/features/listings/listing-page.page.js',
    '../product_info_page/code.html',
    '../src/features/listings/product-info.page.js',
    '../seller_dashboard/code.html',
    '../src/shared/lib/buyer-navigation.js'
  ];

  for (const relPath of files) {
    const content = await readFile(new URL(relPath, import.meta.url), 'utf8');
    assert.doesNotMatch(content, /data-admin-panel-link/, `${relPath} should not contain data-admin-panel-link`);
    assert.doesNotMatch(content, /href=["']\/admin["']/, `${relPath} should not link to /admin`);
    assert.doesNotMatch(content, />Admin Panel</, `${relPath} should not render Admin Panel button`);
  }
});

test('008_verified_seller_auto_approve.sql and storefront pages wire Verified Seller badges, auto-approve, and public custom request RPC', async () => {
  const sql = await readFile(new URL('../supabase/migrations/008_verified_seller_auto_approve.sql', import.meta.url), 'utf8');
  assert.match(sql, /v_seller_verified/i);
  assert.match(sql, /sp\.is_verified = true/i);
  assert.match(sql, /NEW\.status := 'approved'/i);
  assert.match(sql, /GRANT SELECT \(is_verified\) ON TABLE public\.seller_profiles TO anon/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.submit_public_custom_request/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.submit_public_custom_request/i);
  assert.match(sql, /GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role/i);

  const [supabaseClient, listingHtml, productCardJs, productHtml, sellerDashHtml, creationHtml] = await Promise.all([
    Promise.all([
      readFile(new URL('../src/features/auth/auth-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/listings/listings-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/orders/custom-requests-api.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n')),
    Promise.all([readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n')),
    readFile(new URL('../src/features/listings/product-card.js', import.meta.url), 'utf8'),
    Promise.all([readFile(new URL('../product_info_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/product-info.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n')),
    Promise.all([
      readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/dashboard/index.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n')),
    Promise.all([
      readFile(new URL('../seller_product_creation/code.html', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/seller-product-creation.page.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n'))
  ]);

  assert.match(supabaseClient, /seller_profile:seller_profiles\s*\([\s\S]*?is_verified/);
  assert.match(supabaseClient, /submit_public_custom_request/);
  assert.match(`${listingHtml}\n${productCardJs}`, /item\.sellerIsVerified[\s\S]*?data-verified-seller-badge/);
  assert.match(productHtml, /id="detail-seller-verified-badge"/);
  assert.match(productHtml, /item\.sellerIsVerified/);
  assert.match(productHtml, /card\.sellerIsVerified/);
  assert.match(sellerDashHtml, /id="seller-verified-badge"/);
  assert.match(sellerDashHtml, /profile\?\.isVerified/);
  assert.match(creationHtml, /profile\?\.isVerified/);
});

test('admin listing moderation invalidates cross-tab marketplace cache and warns when approved listing belongs to an unverified seller', async () => {
  const [adminJs, supabaseClient, listingHtml] = await Promise.all([
    Promise.all([
      readFile(new URL('../src/features/admin/admin-dashboard.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/admin/users-and-team.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n')),
    Promise.all([
      readFile(new URL('../src/features/auth/auth-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/listings/listings-api.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n')),
    Promise.all([readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n'))
  ]);

  assert.match(supabaseClient, /export const APPROVED_LISTINGS_INVALIDATED_AT_KEY\s*=/);
  assert.match(supabaseClient, /writeApprovedListingsInvalidatedAt\(/);
  assert.match(supabaseClient, /isCacheEntryFresh\('approved_listings_cached_at'\)/);

  assert.match(adminJs, /invalidateApprovedListingsCache/);
  assert.match(adminJs, /async function approveListings[\s\S]*?invalidateApprovedListingsCache\(\)/);
  assert.match(adminJs, /async function submitRejectListings[\s\S]*?invalidateApprovedListingsCache\(\)/);
  assert.match(adminJs, /async function submitEditListingForm[\s\S]*?invalidateApprovedListingsCache\(\)/);
  assert.match(adminJs, /async function toggleSellerVerification[\s\S]*?invalidateApprovedListingsCache\(\)/);
  assert.match(adminJs, /Hidden on marketplace · Verify seller/);
  assert.match(adminJs, /data-listing-hidden-reason/);

  assert.match(listingHtml, /APPROVED_LISTINGS_INVALIDATED_AT_KEY/);
  assert.match(listingHtml, /fetchListingPage\(activeFilters/);
  assert.match(listingHtml, /window\.addEventListener\("storage"/);
});
