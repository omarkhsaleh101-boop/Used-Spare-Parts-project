import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createApp } from '../server.js';
import {
  SUPER_ADMIN_EMAIL,
  extractListingPhotoStoragePaths,
  resolveAdminAccess
} from '../src/lib/supabase-server.js';
import {
  buildAdminWhatsAppLink,
  buildOrdersCsv,
  computeAdminOverviewKpis,
  escapeCsvCell,
  normalizeWhatsAppDigits,
  sanitizeTrendingChips
} from '../admin-helpers.js';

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
        if (op === 'update') {
          const idFilter = filters.find(f => f.col === 'id');
          for (const row of state.seller_profiles) {
            if (!idFilter || row.id === idFilter.val) Object.assign(row, payload);
          }
          return { data: null, error: null };
        }
        return { data: [...state.seller_profiles], error: null };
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
    listings: [{ status: 'pending' }, { status: 'approved' }, { status: 'pending' }],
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

  const app = createApp({
    env: { SUPABASE_SECRET_KEY: 'test-secret-key' },
    logger: { error() {}, warn() {}, info() {} },
    verifyIdToken: async (token) => {
      if (tokens[token]) return tokens[token];
      const err = new Error('Invalid token');
      err.status = 401;
      throw err;
    },
    getAdminClient: () => mock.client
  });

  const { baseUrl, close } = await startTestServer(app);
  try {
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

    // 7. /admin route & /robots.txt
    const adminPageRes = await fetch(`${baseUrl}/admin`);
    assert.equal(adminPageRes.status, 200);
    assert.equal(adminPageRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    const adminHtml = await adminPageRes.text();
    assert.match(adminHtml, /<html dir="ltr" lang="en">/);
    assert.doesNotMatch(adminHtml, /seller-locale\.js/);
    assert.doesNotMatch(adminHtml, /[\u0600-\u06FF]/);

    const robotsRes = await fetch(`${baseUrl}/robots.txt`);
    const robotsTxt = await robotsRes.text();
    assert.match(robotsTxt, /Disallow:\s*\/admin/);
  } finally {
    await close();
  }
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
