import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { createApp } from '../server.js';
import { renderPhotoResponseBadge } from '../src/features/seller/photo-response-badge.js';

function createMockAdminClient({ seed = {} } = {}) {
  const db = {
    seller_profiles: [...(seed.seller_profiles || [])],
    listings: [...(seed.listings || [])],
    orders: [...(seed.orders || [])],
    seller_ratings: [...(seed.seller_ratings || [])]
  };

  function makeBuilder(table) {
    const state = {
      filters: [],
      orderBy: null,
      limitVal: null,
      head: false
    };

    const run = () => {
      let rows = [...(db[table] || [])];
      for (const fn of state.filters) {
        rows = rows.filter(fn);
      }
      if (state.orderBy) {
        const { col, ascending } = state.orderBy;
        rows.sort((a, b) => {
          const av = a[col] ?? '';
          const bv = b[col] ?? '';
          return ascending
            ? String(av).localeCompare(String(bv))
            : String(bv).localeCompare(String(av));
        });
      }
      const totalCount = rows.length;
      if (state.limitVal != null) {
        rows = rows.slice(0, state.limitVal);
      }
      if (state.head) {
        return { data: null, count: totalCount, error: null };
      }
      return { data: rows, count: totalCount, error: null };
    };

    const builder = {
      select(_cols, opts = {}) {
        if (opts && opts.head) state.head = true;
        return builder;
      },
      eq(col, val) {
        state.filters.push(row => row[col] === val);
        return builder;
      },
      in(col, vals) {
        const list = Array.isArray(vals) ? vals : [];
        state.filters.push(row => list.includes(row[col]));
        return builder;
      },
      not(col, op, val) {
        if (op === 'is' && val === null) {
          state.filters.push(row => row[col] != null);
        }
        return builder;
      },
      order(col, opts = {}) {
        state.orderBy = { col, ascending: opts.ascending !== false };
        return builder;
      },
      limit(n) {
        state.limitVal = n;
        return builder;
      },
      maybeSingle() {
        const res = run();
        return Promise.resolve({ data: res.data?.[0] || null, error: null });
      },
      then(resolve, reject) {
        try {
          resolve(run());
        } catch (err) {
          if (reject) reject(err);
        }
      }
    };

    return builder;
  }

  return {
    from(table) {
      return makeBuilder(table);
    }
  };
}

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('GET /api/sellers returns only verified active sellers, excludes unverified and suspended sellers, derives listing vehicles, strips private fields, and computes automatic ratings', async () => {
  const activeSellerId = crypto.randomUUID();
  const unverifiedSellerId = crypto.randomUUID();
  const suspendedSellerId = crypto.randomUUID();

  const mockAdmin = createMockAdminClient({
    seed: {
      seller_profiles: [
        {
          id: activeSellerId,
          store_name: 'مركز النجم للاستيراد',
          seller_name: 'أحمد النجم',
          email: 'private-seller@example.com',
          phone: '01012345678',
          governorate: 'القاهرة',
          area: 'الحرفيين',
          address: 'شارع جمال عبد الناصر 15',
          is_verified: true,
          is_suspended: false,
          suspension_reason: null,
          stocked_makes: ['toyota'],
          stocked_models: { toyota: ['corolla_e170'] },
          created_at: '2026-01-10T10:00:00Z'
        },
        {
          id: unverifiedSellerId,
          store_name: 'متجر جديد غير موثق',
          seller_name: 'تاجر جديد',
          email: 'new-unverified@example.com',
          phone: '01088887777',
          governorate: 'القاهرة',
          area: 'مدينة نصر',
          address: 'مدينة نصر',
          is_verified: false,
          is_suspended: false,
          created_at: '2026-02-01T10:00:00Z'
        },
        {
          id: suspendedSellerId,
          store_name: 'متجر موقوف',
          seller_name: 'تاجر موقوف',
          email: 'suspended@example.com',
          phone: '01199999999',
          governorate: 'الجيزة',
          area: 'فيصل',
          is_verified: false,
          is_suspended: true,
          suspension_reason: 'Violation',
          stocked_makes: ['nissan'],
          stocked_models: {},
          created_at: '2026-02-10T10:00:00Z'
        }
      ],
      listings: [
        {
          id: crypto.randomUUID(),
          seller_id: activeSellerId,
          part_name: 'فانوس أمامي يمين',
          make: 'Nissan',
          model: 'Sunny',
          year: '2020-2022',
          category: 'فوانيس وكشافات',
          price: 2500,
          status: 'approved',
          is_available: true,
          created_at: '2026-11-20T10:00:00Z'
        },
        {
          id: crypto.randomUUID(),
          seller_id: activeSellerId,
          part_name: 'قطعة غير متاحة',
          make: 'BMW',
          model: '320i',
          year: '2019',
          category: 'محرك',
          price: 9000,
          status: 'approved',
          is_available: false,
          created_at: '2026-11-21T10:00:00Z'
        }
      ],
      seller_ratings: [
        {
          id: crypto.randomUUID(),
          order_id: crypto.randomUUID(),
          seller_id: activeSellerId,
          buyer_id: crypto.randomUUID(),
          buyer_name: 'كريم محمد',
          part_name: 'فانوس أمامي يمين',
          rating: 5,
          review_text: 'قطعة ممتازة جداً ومطابقة',
          review_status: 'approved',
          created_at: '2026-11-25T10:00:00Z'
        },
        {
          id: crypto.randomUUID(),
          order_id: crypto.randomUUID(),
          seller_id: activeSellerId,
          buyer_id: crypto.randomUUID(),
          buyer_name: 'يوسف علي',
          part_name: 'دينامو',
          rating: 3,
          review_text: 'مراجعة قيد الانتظار لا يجب إظهارها',
          review_status: 'pending',
          created_at: '2026-11-26T10:00:00Z'
        }
      ],
      orders: [
        { id: crypto.randomUUID(), seller_id: activeSellerId, status: 'delivered' },
        { id: crypto.randomUUID(), seller_id: activeSellerId, status: 'pending' }
      ]
    }
  });

  const app = createApp({
    getAdminClient: () => mockAdmin,
    logger: { error() {}, warn() {}, info() {} }
  });

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/sellers`);
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.total, 1);
    assert.equal(body.sellers.length, 1);

    const seller = body.sellers[0];
    assert.equal(seller.id, activeSellerId);
    assert.equal(seller.storeName, 'مركز النجم للاستيراد');
    assert.equal(seller.sellerName, 'أحمد النجم');
    assert.equal(seller.isVerified, true);
    assert.equal(seller.activeListingsCount, 1);
    assert.equal(seller.completedOrdersCount, 1);

    // Private fields must never leak
    assert.equal('email' in seller, false);
    assert.equal('is_suspended' in seller, false);
    assert.equal('suspension_reason' in seller, false);

    // Vehicles are derived strictly dynamically from verified active listings:
    // Active Nissan Sunny 2020-2022 IS included with years; stale manual Toyota & unavailable BMW are excluded
    assert.deepEqual(seller.stockedMakes, ['nissan']);
    assert.equal(seller.stockedMakes.includes('toyota'), false);
    assert.equal(seller.stockedMakes.includes('bmw'), false);
    assert.ok(seller.stockedModels.nissan.includes('sunny_n17'));
    assert.equal(seller.vehiclesSyncedAutomatically, true);
    assert.equal(Array.isArray(seller.stockedVehicles), true);
    assert.equal(seller.stockedVehicles.length, 1);
    assert.equal(seller.stockedVehicles[0].makeSlug, 'nissan');
    assert.deepEqual(seller.stockedVehicles[0].years, [2020, 2021, 2022]);
    assert.equal(seller.stockedVehicles[0].models[0].modelSlug, 'sunny_n17');
    assert.deepEqual(seller.stockedVehicles[0].models[0].years, [2020, 2021, 2022]);

    // Automatic rating counts BOTH approved & pending ratings: (5 + 3) / 2 = 4.0
    assert.equal(seller.ratingSummary.count, 2);
    assert.equal(seller.ratingSummary.average, 4);
    // Only 1 review is approved/published
    assert.equal(seller.publishedReviewsCount, 1);

    // Lightweight public count mirrors the directory: verified and not suspended only
    const countRes = await fetch(`${baseUrl}/api/sellers/count`);
    assert.equal(countRes.status, 200);
    const countBody = await countRes.json();
    assert.equal(countBody.count, 1);
  });
});

test('GET /api/sellers/:sellerId validates UUID, blocks unverified and suspended sellers, and returns full profile + active listings + only Super-Admin-approved reviews', async () => {
  const activeSellerId = crypto.randomUUID();
  const unverifiedSellerId = crypto.randomUUID();
  const suspendedSellerId = crypto.randomUUID();
  const missingSellerId = crypto.randomUUID();

  const mockAdmin = createMockAdminClient({
    seed: {
      seller_profiles: [
        {
          id: activeSellerId,
          store_name: 'معرض الأصلي لقطع الغيار',
          seller_name: 'محمود سالم',
          email: 'hidden@example.com',
          phone: '01234567890',
          governorate: 'الجيزة',
          area: 'المهندسين',
          address: 'الجيزة، المهندسين - شارع السودان',
          is_verified: true,
          is_suspended: false,
          stocked_makes: ['hyundai'],
          stocked_models: { hyundai: ['elantra_md'] },
          created_at: '2026-03-01T08:00:00Z'
        },
        {
          id: unverifiedSellerId,
          store_name: 'تاجر بانتظار التوثيق',
          seller_name: 'علي حسن',
          is_verified: false,
          is_suspended: false,
          created_at: '2026-03-01T08:00:00Z'
        },
        {
          id: suspendedSellerId,
          store_name: 'متجر معطل',
          is_verified: true,
          is_suspended: true,
          created_at: '2026-03-01T08:00:00Z'
        }
      ],
      listings: [
        {
          id: crypto.randomUUID(),
          seller_id: activeSellerId,
          part_name: 'كمبروسر تكييف أصلي',
          part_number: 'OEM-97701',
          make: 'Hyundai',
          model: 'Tucson',
          year: '2021',
          category: 'تكييف',
          price: 6500,
          warranty_days: 14,
          status: 'approved',
          is_available: true,
          photo_urls: ['https://example.com/part.jpg'],
          created_at: '2026-11-28T10:00:00Z'
        },
        {
          id: crypto.randomUUID(),
          seller_id: activeSellerId,
          part_name: 'قطعة قيد المراجعة',
          make: 'Kia',
          model: 'Cerato',
          category: 'محرك',
          price: 5000,
          status: 'pending',
          is_available: true,
          created_at: '2026-11-29T10:00:00Z'
        }
      ],
      seller_ratings: [
        {
          id: crypto.randomUUID(),
          order_id: crypto.randomUUID(),
          seller_id: activeSellerId,
          buyer_id: crypto.randomUUID(),
          buyer_name: 'عميل موثق',
          part_name: 'كمبروسر تكييف أصلي',
          rating: 5,
          review_text: 'تاجر محترم وسرعة في التوصيل',
          review_status: 'approved',
          created_at: '2026-11-29T10:00:00Z'
        },
        {
          id: crypto.randomUUID(),
          order_id: crypto.randomUUID(),
          seller_id: activeSellerId,
          buyer_id: crypto.randomUUID(),
          buyer_name: 'عميل آخر',
          part_name: 'ردياتير',
          rating: 4,
          review_text: 'تعليق مرفوض لا يظهر للجمهور',
          review_status: 'rejected',
          created_at: '2026-11-30T10:00:00Z'
        }
      ],
      orders: [
        { id: crypto.randomUUID(), seller_id: activeSellerId, status: 'completed' },
        { id: crypto.randomUUID(), seller_id: activeSellerId, status: 'delivered' }
      ]
    }
  });

  const app = createApp({
    getAdminClient: () => mockAdmin,
    logger: { error() {}, warn() {}, info() {} }
  });

  await withServer(app, async (baseUrl) => {
    // 1. Invalid UUID returns 400
    const badRes = await fetch(`${baseUrl}/api/sellers/not-a-uuid`);
    assert.equal(badRes.status, 400);

    // 2. Unverified seller returns 404 (profile hidden from marketplace)
    const unverifiedRes = await fetch(`${baseUrl}/api/sellers/${unverifiedSellerId}`);
    assert.equal(unverifiedRes.status, 404);

    // 3. Suspended seller returns 404
    const suspRes = await fetch(`${baseUrl}/api/sellers/${suspendedSellerId}`);
    assert.equal(suspRes.status, 404);

    // 4. Unknown UUID returns 404
    const missingRes = await fetch(`${baseUrl}/api/sellers/${missingSellerId}`);
    assert.equal(missingRes.status, 404);

    // 4. Active seller returns complete public profile
    const okRes = await fetch(`${baseUrl}/api/sellers/${activeSellerId}`);
    assert.equal(okRes.status, 200);
    const data = await okRes.json();

    assert.equal(data.seller.storeName, 'معرض الأصلي لقطع الغيار');
    assert.equal(data.seller.location, 'الجيزة، المهندسين - شارع السودان');
    assert.equal(data.seller.completedOrdersCount, 2);
    assert.equal('email' in data.seller, false);

    // Strictly dynamic: active approved listing Hyundai Tucson (2021 -> tucson_nx4) with year 2021;
    // stale manual elantra_md and pending Kia Cerato must NOT appear
    assert.deepEqual(data.seller.stockedMakes, ['hyundai']);
    assert.equal(data.seller.stockedModels.hyundai.includes('elantra_md'), false);
    assert.ok(data.seller.stockedModels.hyundai.includes('tucson_nx4') || data.seller.stockedModels.hyundai.includes('tucson_tl'));
    assert.equal(data.seller.stockedVehicles.length, 1);
    assert.deepEqual(data.seller.stockedVehicles[0].years, [2021]);
    assert.equal(data.seller.stockedVehicles[0].models[0].partsCount, 1);
    assert.deepEqual(data.seller.stockedVehicles[0].models[0].years, [2021]);
    // Pending listing (Kia) must not appear
    assert.equal(data.listings.length, 1);
    assert.equal(data.listings[0].partName, 'كمبروسر تكييف أصلي');

    // Automatic rating counts both 5 and 4 -> average 4.5, count 2
    assert.equal(data.ratingSummary.count, 2);
    assert.equal(data.ratingSummary.average, 4.5);

    // Written reviews include ONLY approved review
    assert.equal(data.reviews.length, 1);
    assert.equal(data.reviews[0].reviewText, 'تاجر محترم وسرعة في التوصيل');
    assert.equal('buyerId' in data.reviews[0], false);
  });
});

test('GET /sellers and /seller_profile serve HTML pages with canonical Link headers', async () => {
  const app = createApp({
    getAdminClient: () => null,
    logger: { error() {}, warn() {}, info() {} }
  });

  await withServer(app, async (baseUrl) => {
    const dirRes = await fetch(`${baseUrl}/sellers`);
    assert.equal(dirRes.status, 200);
    assert.match(dirRes.headers.get('content-type') || '', /text\/html/i);
    assert.match(dirRes.headers.get('link') || '', /\/sellers>; rel="canonical"/);
    const dirHtml = await dirRes.text();
    assert.ok(dirHtml.includes('دليل تجار قطع الغيار المعتمدين'));
    assert.equal(dirHtml.includes('https://wa.me/'), false, 'Seller directory cards should not render WhatsApp buttons directly');

    const profileRes = await fetch(`${baseUrl}/seller_profile`);
    assert.equal(profileRes.status, 200);
    assert.match(profileRes.headers.get('content-type') || '', /text\/html/i);
    assert.match(profileRes.headers.get('link') || '', /\/seller_profile>; rel="canonical"/);
    const profileHtml = await profileRes.text();
    assert.ok(profileHtml.includes('السيارات والموديلات التي يعمل بها التاجر'));
    assert.ok(profileHtml.includes('getSellerVehicleDisplayEntries'));
    assert.ok(profileHtml.includes('id="profile-whatsapp-btn"'));
    assert.ok(profileHtml.includes('fill="#25D366"'), 'Seller profile WhatsApp button should match outlined #25D366 icon style');
    assert.ok(profileHtml.includes('id="profile-phone-copy-toast"'), 'Seller profile should include desktop copy-phone popover');
    assert.ok(profileHtml.includes('/api/leads'), 'Seller profile contact actions should record silent leads');
  });
});

test('public profile exposes only a qualifying response-time aggregate', async () => {
  const sellerId = crypto.randomUUID();
  const admin = createMockAdminClient({ seed: { seller_profiles: [{ id: sellerId, store_name: 'متجر', is_verified: true }] } });
  let metric = 15;
  admin.rpc = async (name, args) => {
    assert.equal(name, 'seller_photo_response_minutes');
    assert.equal(args.p_seller_id, sellerId);
    return { data: metric, error: null };
  };
  const app = createApp({ getAdminClient: () => admin, logger: { error() {}, warn() {}, info() {} } });
  await withServer(app, async baseUrl => {
    let response = await fetch(`${baseUrl}/api/sellers/${sellerId}`);
    assert.equal((await response.json()).seller.photoResponseMinutes, 15);
    metric = null;
    response = await fetch(`${baseUrl}/api/sellers/${sellerId}`);
    assert.equal((await response.json()).seller.photoResponseMinutes, null);
    metric = 61;
    response = await fetch(`${baseUrl}/api/sellers/${sellerId}`);
    assert.equal((await response.json()).seller.photoResponseMinutes, null);
    admin.rpc = async () => ({ data: null, error: new Error('migration not applied') });
    response = await fetch(`${baseUrl}/api/sellers/${sellerId}`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).seller.photoResponseMinutes, null);
  });
});

test('directory batches photo metrics and product reviews expose the same eligible response time', async () => {
  const sellerId = crypto.randomUUID();
  const otherId = crypto.randomUUID();
  const hiddenId = crypto.randomUUID();
  const admin = createMockAdminClient({ seed: { seller_profiles: [
    { id: sellerId, store_name: 'Responsive', is_verified: true },
    { id: otherId, store_name: 'New', is_verified: true },
    { id: hiddenId, store_name: 'Suspended', is_verified: true, is_suspended: true }
  ] } });
  let batchCalls = 0;
  let metric = 15;
  admin.rpc = async (name, args) => {
    if (name === 'seller_photo_response_minutes_batch') {
      batchCalls += 1;
      assert.deepEqual(args.p_seller_ids.sort(), [sellerId, otherId].sort());
      return { data: [{ seller_id: sellerId, minutes: metric }, { seller_id: otherId, minutes: null }], error: null };
    }
    assert.equal(name, 'seller_photo_response_minutes');
    assert.equal(args.p_seller_id, sellerId);
    return { data: metric, error: null };
  };
  const app = createApp({ getAdminClient: () => admin, logger: { error() {}, warn() {}, info() {} } });
  await withServer(app, async baseUrl => {
    const script = await fetch(`${baseUrl}/src/features/seller/photo-response-badge.js`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /javascript/);
    let response = await fetch(`${baseUrl}/api/sellers`);
    const directory = await response.json();
    assert.equal(batchCalls, 1);
    assert.equal(directory.sellers.find(seller => seller.id === sellerId).photoResponseMinutes, 15);
    assert.equal(directory.sellers.find(seller => seller.id === otherId).photoResponseMinutes, null);
    assert.equal(directory.sellers.some(seller => seller.id === hiddenId), false);
    response = await fetch(`${baseUrl}/api/sellers/${sellerId}/reviews`);
    assert.equal((await response.json()).photoResponseMinutes, 15);
    response = await fetch(`${baseUrl}/api/sellers/${hiddenId}/reviews`);
    assert.equal((await response.json()).photoResponseMinutes, null);
    metric = 61;
    response = await fetch(`${baseUrl}/api/sellers`);
    assert.ok((await response.json()).sellers.every(seller => seller.photoResponseMinutes === null));
    response = await fetch(`${baseUrl}/api/sellers/${sellerId}/reviews`);
    assert.equal((await response.json()).photoResponseMinutes, null);
    admin.rpc = async () => ({ data: null, error: new Error('RPC unavailable') });
    response = await fetch(`${baseUrl}/api/sellers`);
    assert.equal(response.status, 200);
    assert.ok((await response.json()).sellers.every(seller => seller.photoResponseMinutes === null));
  });
});

test('photo response badge renders localized measured times and hides nonqualifying values', () => {
  assert.match(renderPhotoResponseBadge(15), /عادةً يرد بالصور خلال 15 دقيقة/);
  assert.match(renderPhotoResponseBadge(60, 'en'), /Typically replies with photos in 60 min/);
  for (const value of [null, undefined, 0, -1, 61, 1.5, '15', '<img src=x onerror=alert(1)>']) {
    assert.equal(renderPhotoResponseBadge(value), '');
  }
});

test('product review client preserves the photo response aggregate', async () => {
  const { fetchSellerPublicReviews } = await import('../supabase-client.js');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({
    sellerId: '11111111-1111-4111-8111-111111111111',
    summary: { average: 5, count: 1 },
    reviews: [],
    photoResponseMinutes: 15
  });
  try {
    const data = await fetchSellerPublicReviews('11111111-1111-4111-8111-111111111111');
    assert.equal(data.photoResponseMinutes, 15);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('deriveSellerVehiclesFromListings pulls make, model, and year strictly from verified active listings and seller_account removes manual picker', async () => {
  const { readFile } = await import('node:fs/promises');
  const {
    deriveSellerVehiclesFromListings,
    extractListingYears,
    formatVehicleYearsLabel,
    getSellerVehicleDisplayEntries
  } = await import('../src/features/seller/seller-specialties.js');

  assert.deepEqual(extractListingYears('2018-2020'), [2018, 2019, 2020]);
  assert.deepEqual(extractListingYears('2015, 2017, 2016'), [2015, 2016, 2017]);
  assert.equal(formatVehicleYearsLabel([2018, 2019, 2020, 2022], 'en'), '2018–2020, 2022');

  const derived = deriveSellerVehiclesFromListings([
    { make: 'Toyota', model: 'Corolla', year: '2016-2018', status: 'approved', is_available: true },
    { make: 'Toyota', model: 'Corolla', year: '2019', status: 'approved', is_available: true },
    { make: 'Kia', model: 'Cerato', year: '2020', status: 'pending', is_available: true },
    { make: 'BMW', model: '320i', year: '2021', status: 'approved', is_available: false },
    { make: 'Honda', model: 'Civic', year: '2022', status: 'approved', is_available: true, track_inventory: true, quantity: 0, reserved_quantity: 0 }
  ]);

  assert.deepEqual(derived.stockedMakes, ['toyota']);
  assert.equal(derived.stockedVehicles.length, 1);
  assert.equal(derived.stockedVehicles[0].partsCount, 2);
  assert.deepEqual(derived.stockedVehicles[0].years, [2016, 2017, 2018, 2019]);

  const arEntries = getSellerVehicleDisplayEntries(derived, 'ar');
  assert.equal(arEntries.length, 1);
  assert.equal(arEntries[0].makeLabel, 'تويوتا');
  assert.equal(arEntries[0].models[0].yearLabel, '2016–2019');

  const sellerAccountHtml = await readFile(new URL('../seller_account/code.html', import.meta.url), 'utf8');
  assert.equal(sellerAccountHtml.includes('id="seller-auto-vehicles-box"'), false);
  assert.equal(sellerAccountHtml.includes('id="seller-makes-picker"'), false);

  const sellersPageHtml = await readFile(new URL('../sellers_page/code.html', import.meta.url), 'utf8');
  assert.ok(sellersPageHtml.includes('id="filter-year"'));

  const migrationSql = await readFile(new URL('../supabase/migrations/015_dynamic_seller_vehicles.sql', import.meta.url), 'utf8');
  assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS stocked_vehicles JSONB/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.sync_seller_profile_vehicles/);
  assert.match(migrationSql, /CREATE TRIGGER trg_listings_sync_seller_vehicles/);
  assert.match(migrationSql, /NOTIFY pgrst, 'reload schema';/);
});

test('unverified seller marketplace gating hides listings/profiles and handles 42501 seller_profiles permission fallback cleanly', async () => {
  const { readFile } = await import('node:fs/promises');
  const {
    isListingVisibleOnMarketplace,
    isMissingVerifiedColumnError
  } = await import('../supabase-client.js');

  // Regression: Postgres column-level privilege denial on seller_profiles triggers clean select fallback
  assert.equal(
    isMissingVerifiedColumnError({ code: '42501', message: 'permission denied for table seller_profiles' }),
    true
  );
  assert.equal(
    isMissingVerifiedColumnError({ code: '42703', message: 'column listings.part_type does not exist' }),
    true
  );
  assert.equal(
    isMissingVerifiedColumnError({ code: '42501', message: 'permission denied for table orders' }),
    false
  );

  // Marketplace visibility requires approved + available
  assert.equal(
    isListingVisibleOnMarketplace({ status: 'approved', isAvailable: true, sellerIsVerified: true }),
    true
  );
  assert.equal(
    isListingVisibleOnMarketplace({ status: 'approved', isAvailable: true, sellerIsVerified: false }),
    true
  );
  assert.equal(
    isListingVisibleOnMarketplace({ status: 'pending', isAvailable: true, sellerIsVerified: true }),
    false
  );
  assert.equal(
    isListingVisibleOnMarketplace({ status: 'approved', isAvailable: false, sellerIsVerified: true }),
    false
  );
  assert.equal(
    isListingVisibleOnMarketplace({ isDemoListing: true, status: 'approved', isAvailable: true, sellerIsVerified: false }),
    true
  );

  // Migration 016 enforces DB-level gating for unverified sellers + anon grants
  const migration16 = await readFile(new URL('../supabase/migrations/016_unverified_seller_marketplace_gating.sql', import.meta.url), 'utf8');
  assert.match(migration16, /ALTER COLUMN is_verified SET DEFAULT false/);
  assert.match(migration16, /GRANT SELECT \(id, store_name, phone, governorate, area, address, track_inventory, is_verified\)\s+ON TABLE public\.seller_profiles TO anon/i);
  assert.match(migration16, /CREATE POLICY "listings_public_approved_read"[\s\S]*?public\.is_seller_verified\(seller_id\)/);
  assert.match(migration16, /CREATE POLICY "seller_profiles_public_active_sellers_read"[\s\S]*?is_verified = true/);
  assert.match(migration16, /CREATE OR REPLACE FUNCTION public\.get_available_vehicle_options[\s\S]*?public\.is_seller_verified\(l\.seller_id\)/);
  assert.match(migration16, /NOTIFY pgrst, 'reload schema';/);

  // Seller dashboard & account show clear pending-verification banners and empty-inventory onboarding
  const dashboardHtml = await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8');
  const dashboardJs = await readFile(new URL('../src/features/seller/dashboard/inventory-table.js', import.meta.url), 'utf8');
  assert.ok(dashboardHtml.includes('id="seller-unverified-banner"'));
  assert.ok(dashboardJs.includes('id="seller-empty-inventory-onboarding"'));
  assert.ok(dashboardJs.includes('if (state.allListings.length === 0)'));
  assert.ok(dashboardHtml.includes('href="/seller_product_creation"'));
  assert.ok(dashboardHtml.includes('href="/seller_product_import"'));
  assert.ok(dashboardHtml.includes('data-open-handwritten-scanner="inventory"'));
  const accountHtml = await readFile(new URL('../seller_account/code.html', import.meta.url), 'utf8');
  assert.ok(accountHtml.includes('id="seller-account-unverified-banner"'));
});


