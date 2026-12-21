import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.js';
import {
  buildSellerQuoteWhatsAppShareUrl,
  formatSellerQuoteWhatsAppMessage,
  normalizePackageSize
} from '../src/features/orders/order-visual-proof.js';
import {
  PROOF_TOKEN_PURPOSES,
  signOrderCapabilityToken,
  verifyOrderCapabilityToken
} from '../src/features/orders/server/order-proof-tokens.js';

const ROOT_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const LISTING_UNPRICED_ID = '11111111-1111-4111-8111-111111111191';
const LISTING_PRICED_ID = '11111111-1111-4111-8111-111111111192';
const SELLER_ID = '22222222-2222-4222-8222-222222222291';
const BUYER_ID = '44444444-4444-4444-8444-444444444491';
const proofPhotoUrl = (orderId, name) =>
  `https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/order-inspection-media/order-proofs/${orderId}/${name}`;
const TINY_JPEG_DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

function createMockSupabaseAdmin({ listings = [], sellerProfiles = [], buyerProfiles = [], orders = [], missingPackageSizeColumn = false } = {}) {
  const db = {
    listings: [...listings],
    seller_profiles: [...sellerProfiles],
    buyer_profiles: [...buyerProfiles],
    orders: [...orders],
    seller_leads: [],
    admin_audit_logs: [],
    demo_shipping_rates: [{ governorate: 'cairo', package_size: 'medium', amount_piasters: 7500 }],
    demo_checkout_orders: []
  };

  function makeQuery(tableName) {
    const state = {
      filters: [],
      mode: 'select',
      insertData: null,
      updateData: null,
      orderBy: null,
      limitVal: null
    };

    const builder = {
      select() { return builder; },
      insert(payload) {
        state.mode = 'insert';
        state.insertData = Array.isArray(payload) ? payload : [payload];
        return builder;
      },
      update(payload) {
        state.mode = 'update';
        state.updateData = payload;
        return builder;
      },
      eq(col, val) {
        state.filters.push(row => String(row?.[col] ?? '') === String(val ?? ''));
        return builder;
      },
      is(col, val) {
        state.filters.push(row => (val === null ? (row?.[col] === null || row?.[col] === undefined) : row?.[col] === val));
        return builder;
      },
      in(col, vals) {
        const set = new Set((vals || []).map(v => String(v)));
        state.filters.push(row => set.has(String(row?.[col] ?? '')));
        return builder;
      },
      order(col, { ascending = true } = {}) {
        state.orderBy = { col, ascending };
        return builder;
      },
      limit(n) {
        state.limitVal = n;
        return builder;
      },
      maybeSingle() {
        return execute(true);
      },
      single() {
        return execute(true, true);
      },
      then(resolve, reject) {
        return execute(false).then(resolve, reject);
      }
    };

    async function execute(isSingle = false, requireSingle = false) {
      const table = db[tableName] || (db[tableName] = []);

      if (state.mode === 'insert') {
        const inserted = state.insertData.map(item => ({
          id: item.id || `00000000-0000-4000-8000-${String(table.length + 1).padStart(12, '0')}`,
          created_at: item.created_at || new Date().toISOString(),
          updated_at: item.updated_at || new Date().toISOString(),
          ...item
        }));
        table.push(...inserted);
        if (isSingle) return { data: inserted[0], error: null };
        return { data: inserted, error: null };
      }

      let matched = table.filter(row => state.filters.every(fn => fn(row)));
      if (state.orderBy) {
        const { col, ascending } = state.orderBy;
        matched = [...matched].sort((a, b) => {
          const av = String(a?.[col] ?? '');
          const bv = String(b?.[col] ?? '');
          return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (state.limitVal !== null) {
        matched = matched.slice(0, state.limitVal);
      }

      if (state.mode === 'update') {
        if (
          tableName === 'orders' &&
          missingPackageSizeColumn &&
          Object.prototype.hasOwnProperty.call(state.updateData || {}, 'package_size')
        ) {
          return {
            data: null,
            error: {
              code: 'PGRST204',
              message: "Could not find the 'package_size' column of 'orders' in the schema cache"
            }
          };
        }
        const updated = [];
        for (const row of matched) {
          Object.assign(row, state.updateData);
          updated.push({ ...row });
        }
        if (isSingle) {
          return { data: updated[0] || null, error: updated.length === 0 && requireSingle ? { message: 'Not found' } : null };
        }
        return { data: updated, error: null };
      }

      if (isSingle) {
        return { data: matched[0] ? { ...matched[0] } : null, error: matched.length === 0 && requireSingle ? { message: 'Not found' } : null };
      }
      return { data: matched.map(r => ({ ...r })), error: null };
    }

    return builder;
  }

  return {
    db,
    from(tableName) {
      return makeQuery(tableName);
    },
    async rpc(name, args) {
      if (name === 'demo_submit_proof') {
        const order = db.orders.find(o => o.id === args.p_order_id);
        if (!order) return { data: null, error: { message: 'Order not found' } };
        if (args.p_order_price !== null && args.p_order_price !== undefined) {
          order.listing_price = Number(args.p_order_price);
        }
        order.inspection_photos = args.p_photos;
        order.inspection_video_url = args.p_video;
        order.worker_name = args.p_worker;
        order.visual_status = args.p_keep_buyer_approved ? 'buyer_approved' : 'pending_buyer_approval';
        const existingDemo = db.demo_checkout_orders.find(d => d.order_id === args.p_order_id);
        if (existingDemo) existingDemo.package_size = args.p_package_size;
        else db.demo_checkout_orders.push({ order_id: args.p_order_id, package_size: args.p_package_size });
        return { data: null, error: null };
      }
      return { data: null, error: null };
    }
  };
}

async function startTestServer(app) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise(resolve => server.close(resolve))
  };
}

test('SELLER_QUOTE token signing enforces purpose isolation and valid package sizes', () => {
  const env = { ORDER_TOKEN_SECRET: 'instant-quote-test-secret' };
  const orderId = 'aaaaaaaa-aaaa-4aaa-8aaa-111111111191';

  assert.equal(normalizePackageSize('MEDIUM'), 'medium');
  assert.equal(normalizePackageSize('xl'), '');

  const quoteToken = signOrderCapabilityToken({
    orderId,
    sellerId: SELLER_ID,
    purpose: PROOF_TOKEN_PURPOSES.SELLER_QUOTE,
    env
  });

  const valid = verifyOrderCapabilityToken(quoteToken, {
    expectedPurposes: [PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, PROOF_TOKEN_PURPOSES.SELLER_QUOTE],
    env
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.payload.purpose, PROOF_TOKEN_PURPOSES.SELLER_QUOTE);
  assert.equal(valid.payload.orderId, orderId);

  const rejectedAsBuyer = verifyOrderCapabilityToken(quoteToken, {
    expectedPurpose: PROOF_TOKEN_PURPOSES.BUYER_PROOF,
    env
  });
  assert.equal(rejectedAsBuyer.valid, false);

  const rejectedAsWorkerOnly = verifyOrderCapabilityToken(quoteToken, {
    expectedPurpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE,
    env
  });
  assert.equal(rejectedAsWorkerOnly.valid, false);
});

test('WhatsApp instant quote helpers format priced and unpriced orders cleanly', () => {
  const quoteUrl = 'https://souqalasli.example/order_capture?token=abc';
  const unpricedMsg = formatSellerQuoteWhatsAppMessage({
    order: {
      orderNumber: 'ORD-901',
      partName: 'مرآة جانبية يمين',
      listingMake: 'تويوتا',
      listingModel: 'كورولا',
      listingYear: '2021',
      quantity: 1,
      governorate: 'القاهرة',
      listingPrice: 0
    },
    quoteUrl,
    lang: 'ar'
  });
  assert.match(unpricedMsg, /ORD-901/);
  assert.match(unpricedMsg, /غير محدد/);
  assert.match(unpricedMsg, /القاهرة/);
  assert.ok(unpricedMsg.includes(quoteUrl));

  const waUrl = buildSellerQuoteWhatsAppShareUrl({
    order: { orderNumber: 'ORD-902', partName: 'فانوس أمامي', listingPrice: 1200, quantity: 1 },
    quoteUrl,
    sellerPhone: '01012345678',
    lang: 'ar'
  });
  assert.ok(waUrl.startsWith('https://wa.me/201012345678?text='));
  const decoded = decodeURIComponent(waUrl.split('text=')[1]);
  assert.match(decoded, /1,200 ج\.م/);
  assert.ok(decoded.includes(quoteUrl));
});

test('Order request returns instant quote WhatsApp magic link and supports 1-tap price, photos, and size submission without login', async () => {
  const mockAdmin = createMockSupabaseAdmin({
    listings: [
      {
        id: LISTING_UNPRICED_ID,
        seller_id: SELLER_ID,
        part_name: 'دينامو أصلي',
        part_type: 'new',
        condition: 'جديد',
        category: 'كهرباء وكنترولات',
        make: 'هيونداي',
        model: 'إلنترا',
        year: '2020',
        position: 'أمامي',
        price: 0,
        status: 'approved',
        is_available: true,
        track_inventory: false
      },
      {
        id: LISTING_PRICED_ID,
        seller_id: SELLER_ID,
        part_name: 'فانوس أمامي شمال',
        part_type: 'used',
        condition: 'استيراد فرز أول',
        category: 'فوانيس ومرايات',
        make: 'كيا',
        model: 'سيراتو',
        year: '2019',
        position: 'أمامي شمال',
        price: 1800,
        status: 'approved',
        is_available: true,
        track_inventory: false
      }
    ],
    sellerProfiles: [
      { id: SELLER_ID, store_name: 'مركز النور لقطع الغيار', phone: '01099887766', is_verified: true, is_suspended: false }
    ],
    buyerProfiles: [
      { id: BUYER_ID, buyer_name: 'أحمد محمود', phone: '01055443322' }
    ]
  });

  const app = createApp({
    getAdminClient: () => mockAdmin,
    verifyIdToken: async (token) => {
      if (token === 'buyer-token') return { uid: BUYER_ID, email: '01055443322@buyer-login.souqalasli.com' };
      throw new Error('Unauthorized');
    },
    resolveAdmin: async () => ({ isAdmin: false, role: null }),
    env: {
      ORDER_TOKEN_SECRET: 'instant-quote-integration-secret',
      PROTOTYPE_CHECKOUT_ENABLED: 'false'
    },
    logger: { info() {}, warn() {}, error() {} }
  });

  const { baseUrl, close } = await startTestServer(app);
  try {
    // 1. Unpriced "new" listing MUST stay in quote-required flow (not directCheckout) and emit instant-quote magic link
    const createUnpricedRes = await fetch(`${baseUrl}/api/orders/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-token' },
      body: JSON.stringify({
        listingId: LISTING_UNPRICED_ID,
        buyerName: 'أحمد محمود',
        buyerPhone: '01055443322',
        governorate: 'القاهرة',
        addressNotes: 'مدينة نصر شارع عباس العقاد',
        quantity: 1,
        engineCC: '1600'
      })
    });
    assert.equal(createUnpricedRes.status, 201);
    const unpricedBody = await createUnpricedRes.json();
    assert.equal(unpricedBody.order.directCheckout, false);
    assert.equal(unpricedBody.order.visualStatus, 'awaiting_capture');
    assert.ok(unpricedBody.sellerQuoteUrl.includes('/order_capture?token='));
    assert.ok(unpricedBody.sellerWhatsAppUrl.startsWith('https://wa.me/201099887766?text='));
    const unpricedDecodedWa = decodeURIComponent(unpricedBody.sellerWhatsAppUrl.split('text=')[1]);
    assert.ok(unpricedDecodedWa.includes(unpricedBody.sellerQuoteUrl));

    // 2. Seller opens magic link without login: sees quoteMode=true, priceMissing=true, governorate, NO buyer phone/name/street
    const quoteToken = new URL(unpricedBody.sellerQuoteUrl).searchParams.get('token');
    const getQuoteRes = await fetch(`${baseUrl}/api/order-capture?token=${encodeURIComponent(quoteToken)}`);
    assert.equal(getQuoteRes.status, 200);
    const getQuoteData = await getQuoteRes.json();
    assert.equal(getQuoteData.quoteMode, true);
    assert.equal(getQuoteData.priceMissing, true);
    assert.equal(getQuoteData.order.governorate, 'القاهرة');
    assert.equal(getQuoteData.order.buyerName, undefined);
    assert.equal(getQuoteData.order.buyerContact, undefined);
    assert.equal(getQuoteData.order.addressNotes, undefined);

    // 3. Submitting without price when price was missing is rejected (400)
    const missingPriceRes = await fetch(`${baseUrl}/api/order-capture/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: quoteToken,
        photos: [proofPhotoUrl(unpricedBody.order.id, 'p1.jpg'), TINY_JPEG_DATA_URL],
        packageSize: 'medium'
      })
    });
    assert.equal(missingPriceRes.status, 400);

    // 4. Submitting without packageSize is rejected (400)
    const missingSizeRes = await fetch(`${baseUrl}/api/order-capture/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: quoteToken,
        orderPrice: 2450,
        photos: [proofPhotoUrl(unpricedBody.order.id, 'p1.jpg'), TINY_JPEG_DATA_URL]
      })
    });
    assert.equal(missingSizeRes.status, 400);

    // 5. Submitting valid price + photos + size succeeds and returns buyerProofUrl
    const submitQuoteRes = await fetch(`${baseUrl}/api/order-capture/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: quoteToken,
        orderPrice: 2450,
        packageSize: 'medium',
        photos: [proofPhotoUrl(unpricedBody.order.id, 'p1.jpg'), TINY_JPEG_DATA_URL],
        workerName: 'التاجر'
      })
    });
    assert.equal(submitQuoteRes.status, 200);
    const submitQuoteData = await submitQuoteRes.json();
    assert.equal(submitQuoteData.quoteMode, true);
    assert.equal(submitQuoteData.packageSize, 'medium');
    assert.equal(submitQuoteData.order.listingPrice, 2450);
    assert.equal(submitQuoteData.order.visualStatus, 'pending_buyer_approval');
    assert.ok(submitQuoteData.buyerProofUrl.includes('/order_proof?token='));

    // 6. Priced order: omitting orderPrice on submit preserves existing price (never overwrites to 0)
    const createPricedRes = await fetch(`${baseUrl}/api/orders/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-token' },
      body: JSON.stringify({
        listingId: LISTING_PRICED_ID,
        buyerName: 'أحمد محمود',
        buyerPhone: '01055443322',
        governorate: 'الإسكندرية',
        addressNotes: 'سموحة',
        quantity: 1
      })
    });
    assert.equal(createPricedRes.status, 201);
    const pricedBody = await createPricedRes.json();
    const pricedToken = new URL(pricedBody.sellerQuoteUrl).searchParams.get('token');

    const submitKeepPriceRes = await fetch(`${baseUrl}/api/order-capture/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: pricedToken,
        packageSize: 'small',
        photos: [proofPhotoUrl(pricedBody.order.id, 'p2.jpg'), TINY_JPEG_DATA_URL]
      })
    });
    assert.equal(submitKeepPriceRes.status, 200);
    const submitKeepPriceData = await submitKeepPriceRes.json();
    assert.equal(submitKeepPriceData.order.listingPrice, 1800);
    assert.equal(submitKeepPriceData.packageSize, 'small');
  } finally {
    await close();
  }
});

test('Seller instant quote submission gracefully persists price, photos, and packageSize fallback when package_size column is unmigrated', async () => {
  const mockAdmin = createMockSupabaseAdmin({
    missingPackageSizeColumn: true,
    listings: [
      {
        id: LISTING_UNPRICED_ID,
        seller_id: SELLER_ID,
        part_name: 'ريداتير مياه',
        part_type: 'used',
        condition: 'استيراد',
        make: 'تويوتا',
        model: 'كورولا',
        year: '2020',
        price: 0,
        status: 'approved',
        is_available: true
      }
    ],
    sellerProfiles: [{ id: SELLER_ID, store_name: 'متجر السلام', phone: '01099887766', is_verified: true, is_suspended: false }],
    buyerProfiles: [{ id: BUYER_ID, buyer_name: 'أحمد', phone: '01055443322' }]
  });

  const app = createApp({
    getAdminClient: () => mockAdmin,
    verifyIdToken: async () => ({ uid: BUYER_ID, email: '01055443322@buyer-login.souqalasli.com' }),
    resolveAdmin: async () => ({ isAdmin: false, role: null }),
    env: {
      ORDER_TOKEN_SECRET: 'fallback-package-size-secret',
      PROTOTYPE_CHECKOUT_ENABLED: 'false'
    },
    logger: { info() {}, warn() {}, error() {} }
  });

  const { baseUrl, close } = await startTestServer(app);
  try {
    const createRes = await fetch(`${baseUrl}/api/orders/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-token' },
      body: JSON.stringify({
        listingId: LISTING_UNPRICED_ID,
        buyerName: 'أحمد',
        buyerPhone: '01055443322',
        governorate: 'الجيزة',
        addressNotes: 'الدقي',
        quantity: 1,
        engineCC: '1600'
      })
    });
    assert.equal(createRes.status, 201);
    const { sellerQuoteUrl, order: createdOrder } = await createRes.json();
    const quoteToken = new URL(sellerQuoteUrl).searchParams.get('token');

    const submitRes = await fetch(`${baseUrl}/api/order-capture/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: quoteToken,
        orderPrice: 3100,
        packageSize: 'large',
        photos: [proofPhotoUrl(createdOrder.id, 'rad1.jpg'), TINY_JPEG_DATA_URL]
      })
    });
    assert.equal(submitRes.status, 200);
    const submitData = await submitRes.json();
    assert.equal(submitData.order.listingPrice, 3100);
    assert.equal(submitData.packageSize, 'large');

    // Re-fetching magic link reads back persisted price + fallback packageSize
    const reloadRes = await fetch(`${baseUrl}/api/order-capture?token=${encodeURIComponent(quoteToken)}`);
    assert.equal(reloadRes.status, 200);
    const reloadData = await reloadRes.json();
    assert.equal(reloadData.order.listingPrice, 3100);
    assert.equal(reloadData.priceMissing, false);
    assert.equal(reloadData.packageSize, 'large');
  } finally {
    await close();
  }
});

test('Static route /seller_quote and UI instant-quote contracts are wired cleanly', async () => {
  const captureHtml = fs.readFileSync(path.join(ROOT_DIR, 'order_capture', 'code.html'), 'utf8');
  const captureJs = fs.readFileSync(path.join(ROOT_DIR, 'src', 'features', 'orders', 'order-capture.page.js'), 'utf8');
  const productHtml = `${fs.readFileSync(path.join(ROOT_DIR, 'product_info_page', 'code.html'), 'utf8')}\n${fs.readFileSync(path.join(ROOT_DIR, 'src', 'features', 'listings', 'product-info.page.js'), 'utf8')}`;

  assert.ok(captureHtml.includes('id="capture-price-section"'));
  assert.ok(captureHtml.includes('id="capture-price-input"'));
  assert.ok(captureHtml.includes('id="btn-edit-price"'));
  assert.ok(captureHtml.includes('data-package-size="small"'));
  assert.ok(captureHtml.includes('data-package-size="medium"'));
  assert.ok(captureHtml.includes('data-package-size="large"'));
  assert.ok(captureHtml.includes('id="btn-take-photo"'));
  assert.ok(captureHtml.includes('id="btn-record-video"'));
  assert.ok(captureHtml.includes('id="worker-name-input"'));
  assert.equal(/window\.open|window\.alert/.test(`${captureHtml}\n${captureJs}`), false);

  assert.ok(productHtml.includes('responseData.sellerWhatsAppUrl'));
  assert.ok(productHtml.includes('responseData.sellerQuoteUrl'));
  assert.ok(productHtml.includes('responseData.whatsappNotification'));

  const app = createApp({
    env: { ORDER_TOKEN_SECRET: 'route-test-secret' },
    logger: { info() {}, warn() {}, error() {} }
  });
  const { baseUrl, close } = await startTestServer(app);
  try {
    const res = await fetch(`${baseUrl}/seller_quote?token=demo`);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.ok(body.includes('id="capture-price-input"'));
  } finally {
    await close();
  }
});

test('Server WhatsApp dispatch supports Meta template/text, Twilio, HTTPS webhook, SSRF blocking, and auth phone fallback', async () => {
  const createOrderFixture = ({ sellerProfilePhone = '01099887766', authUserPhone = '' } = {}) => {
    const mockAdmin = createMockSupabaseAdmin({
      listings: [
        {
          id: LISTING_UNPRICED_ID,
          seller_id: SELLER_ID,
          part_name: 'دينامو أصلي',
          part_type: 'new',
          condition: 'جديد',
          make: 'هيونداي',
          model: 'إلنترا',
          year: '2020',
          price: 0,
          status: 'approved',
          is_available: true
        }
      ],
      sellerProfiles: [
        { id: SELLER_ID, store_name: 'مركز النور', phone: sellerProfilePhone, is_verified: true, is_suspended: false }
      ],
      buyerProfiles: [
        { id: BUYER_ID, buyer_name: 'أحمد', phone: '01055443322' }
      ]
    });
    if (authUserPhone) {
      mockAdmin.auth = {
        admin: {
          async getUserById(uid) {
            if (uid === SELLER_ID) {
              return { data: { user: { id: SELLER_ID, phone: authUserPhone, user_metadata: {} } }, error: null };
            }
            return { data: { user: null }, error: null };
          }
        }
      };
    }
    return mockAdmin;
  };

  // 1. Unconfigured provider reports clear provider_not_configured status
  {
    const mockAdmin = createOrderFixture();
    const app = createApp({
      getAdminClient: () => mockAdmin,
      verifyIdToken: async () => ({ uid: BUYER_ID, email: '01055443322@buyer-login.souqalasli.com' }),
      resolveAdmin: async () => ({ isAdmin: false, role: null }),
      env: { ORDER_TOKEN_SECRET: 'wa-status-secret' },
      logger: { info() {}, warn() {}, error() {} }
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const res = await fetch(`${baseUrl}/api/orders/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-token' },
        body: JSON.stringify({
          listingId: LISTING_UNPRICED_ID,
          buyerName: 'أحمد',
          buyerPhone: '01055443322',
          governorate: 'القاهرة',
          quantity: 1,
          engineCC: '1600'
        })
      });
      assert.equal(res.status, 201);
      const data = await res.json();
      assert.deepEqual(data.whatsappNotification, {
        attempted: false,
        sent: false,
        provider: 'none',
        reason: 'provider_not_configured',
        hasSellerPhone: true
      });
    } finally {
      await close();
    }
  }

  // 2. Meta Cloud API Template Mode + auth.admin.getUserById phone fallback
  {
    const calls = [];
    const mockAdmin = createOrderFixture({ sellerProfilePhone: '', authUserPhone: '+201122334455' });
    const app = createApp({
      getAdminClient: () => mockAdmin,
      verifyIdToken: async () => ({ uid: BUYER_ID, email: '01055443322@buyer-login.souqalasli.com' }),
      resolveAdmin: async () => ({ isAdmin: false, role: null }),
      whatsappFetcher: async (url, init) => {
        calls.push({ url, init, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ messages: [{ id: 'wamid.test1' }] }), { status: 200 });
      },
      env: {
        ORDER_TOKEN_SECRET: 'wa-meta-secret',
        WHATSAPP_CLOUD_API_TOKEN: 'meta-token-123',
        WHATSAPP_PHONE_NUMBER_ID: '9988776655',
        WHATSAPP_CLOUD_TEMPLATE_NAME: 'seller_instant_quote',
        WHATSAPP_CLOUD_TEMPLATE_LANG: 'ar'
      },
      logger: { info() {}, warn() {}, error() {} }
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const res = await fetch(`${baseUrl}/api/orders/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-token' },
        body: JSON.stringify({
          listingId: LISTING_UNPRICED_ID,
          buyerName: 'أحمد',
          buyerPhone: '01055443322',
          governorate: 'الجيزة',
          quantity: 1,
          engineCC: '1600'
        })
      });
      assert.equal(res.status, 201);
      const data = await res.json();
      assert.equal(data.whatsappNotification.sent, true);
      assert.equal(data.whatsappNotification.provider, 'meta_cloud');
      assert.equal(calls.length, 1);
      assert.ok(calls[0].url.includes('/9988776655/messages'));
      assert.equal(calls[0].body.to, '201122334455');
      assert.equal(calls[0].body.type, 'template');
      assert.equal(calls[0].body.template.name, 'seller_instant_quote');
      assert.ok(data.sellerWhatsAppUrl.startsWith('https://wa.me/201122334455?text='));
    } finally {
      await close();
    }
  }

  // 3. Twilio WhatsApp API dispatch
  {
    const calls = [];
    const mockAdmin = createOrderFixture();
    const app = createApp({
      getAdminClient: () => mockAdmin,
      verifyIdToken: async () => ({ uid: BUYER_ID, email: '01055443322@buyer-login.souqalasli.com' }),
      resolveAdmin: async () => ({ isAdmin: false, role: null }),
      whatsappFetcher: async (url, init) => {
        calls.push({ url, init });
        return new Response(JSON.stringify({ sid: 'SM123' }), { status: 201 });
      },
      env: {
        ORDER_TOKEN_SECRET: 'wa-twilio-secret',
        TWILIO_ACCOUNT_SID: 'AC123456',
        TWILIO_AUTH_TOKEN: 'twilio-secret',
        TWILIO_WHATSAPP_FROM: 'whatsapp:+14155238886'
      },
      logger: { info() {}, warn() {}, error() {} }
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const res = await fetch(`${baseUrl}/api/orders/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-token' },
        body: JSON.stringify({
          listingId: LISTING_UNPRICED_ID,
          buyerName: 'أحمد',
          buyerPhone: '01055443322',
          governorate: 'القاهرة',
          quantity: 1,
          engineCC: '1600'
        })
      });
      assert.equal(res.status, 201);
      const data = await res.json();
      assert.equal(data.whatsappNotification.sent, true);
      assert.equal(data.whatsappNotification.provider, 'twilio');
      assert.equal(calls.length, 1);
      assert.ok(calls[0].url.includes('/Accounts/AC123456/Messages.json'));
      const params = new URLSearchParams(calls[0].init.body);
      assert.equal(params.get('From'), 'whatsapp:+14155238886');
      assert.equal(params.get('To'), 'whatsapp:+201099887766');
      assert.ok(params.get('Body').includes(data.sellerQuoteUrl));
    } finally {
      await close();
    }
  }

  // 4. Custom HTTPS Webhook dispatch AND SSRF blocking of private/non-https URLs
  for (const unsafeUrl of ['http://hooks.example.com/wa', 'https://127.0.0.1/wa', 'https://169.254.169.254/latest']) {
    let called = false;
    const mockAdmin = createOrderFixture();
    const app = createApp({
      getAdminClient: () => mockAdmin,
      verifyIdToken: async () => ({ uid: BUYER_ID, email: '01055443322@buyer-login.souqalasli.com' }),
      resolveAdmin: async () => ({ isAdmin: false, role: null }),
      whatsappFetcher: async () => {
        called = true;
        return new Response('ok', { status: 200 });
      },
      env: {
        ORDER_TOKEN_SECRET: 'wa-ssrf-secret',
        WHATSAPP_WEBHOOK_URL: unsafeUrl
      },
      logger: { info() {}, warn() {}, error() {} }
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const res = await fetch(`${baseUrl}/api/orders/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-token' },
        body: JSON.stringify({
          listingId: LISTING_UNPRICED_ID,
          buyerName: 'أحمد',
          buyerPhone: '01055443322',
          governorate: 'القاهرة',
          quantity: 1,
          engineCC: '1600'
        })
      });
      assert.equal(res.status, 201);
      const data = await res.json();
      assert.equal(called, false);
      assert.equal(data.whatsappNotification.reason, 'unsafe_webhook_url');
      assert.equal(data.whatsappNotification.sent, false);
    } finally {
      await close();
    }
  }

  {
    const calls = [];
    const mockAdmin = createOrderFixture();
    const app = createApp({
      getAdminClient: () => mockAdmin,
      verifyIdToken: async () => ({ uid: BUYER_ID, email: '01055443322@buyer-login.souqalasli.com' }),
      resolveAdmin: async () => ({ isAdmin: false, role: null }),
      whatsappFetcher: async (url, init) => {
        calls.push({ url, init, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      env: {
        ORDER_TOKEN_SECRET: 'wa-webhook-secret',
        WHATSAPP_WEBHOOK_URL: 'https://hooks.example.com/whatsapp-send',
        WHATSAPP_WEBHOOK_TOKEN: 'hook-bearer-999'
      },
      logger: { info() {}, warn() {}, error() {} }
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const res = await fetch(`${baseUrl}/api/orders/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-token' },
        body: JSON.stringify({
          listingId: LISTING_UNPRICED_ID,
          buyerName: 'أحمد',
          buyerPhone: '01055443322',
          governorate: 'القاهرة',
          quantity: 1,
          engineCC: '1600'
        })
      });
      assert.equal(res.status, 201);
      const data = await res.json();
      assert.equal(data.whatsappNotification.sent, true);
      assert.equal(data.whatsappNotification.provider, 'webhook');
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://hooks.example.com/whatsapp-send');
      assert.equal(calls[0].init.headers.Authorization, 'Bearer hook-bearer-999');
      assert.equal(calls[0].body.toDigits, '201099887766');
      assert.equal(calls[0].body.quoteUrl, data.sellerQuoteUrl);
    } finally {
      await close();
    }
  }
});

test('Admin assigning a custom request triggers seller WhatsApp dispatch and returns sellerWhatsAppUrl', async () => {
  const CUSTOM_REQ_ID = '55555555-5555-4555-8555-555555555599';
  const ADMIN_ID = '66666666-6666-4666-8666-666666666699';
  const mockAdmin = createMockSupabaseAdmin({
    sellerProfiles: [
      { id: SELLER_ID, store_name: 'مركز الفرسان', seller_name: 'خالد', phone: '01099887766', is_verified: true, is_suspended: false }
    ]
  });
  mockAdmin.db.custom_requests = [
    {
      id: CUSTOM_REQ_ID,
      car_details: 'تويوتا كورولا 2021',
      part_description: 'اكصدام أمامي أصلي',
      vin: 'JTD123456',
      status: 'pending',
      assigned_seller_id: null
    }
  ];

  const webhookCalls = [];
  const app = createApp({
    getAdminClient: () => mockAdmin,
    verifyIdToken: async (token) => {
      if (token === 'admin-token') return { uid: ADMIN_ID, email: 'admin@souqalasli.com' };
      throw new Error('Unauthorized');
    },
    resolveAdmin: async () => ({ isAdmin: true, role: 'super_admin', email: 'admin@souqalasli.com' }),
    whatsappFetcher: async (url, init) => {
      webhookCalls.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
    env: {
      SUPABASE_SECRET_KEY: 'test-secret',
      ORDER_TOKEN_SECRET: 'custom-req-wa-secret',
      WHATSAPP_WEBHOOK_URL: 'https://hooks.example.com/custom-assign'
    },
    logger: { info() {}, warn() {}, error() {} }
  });

  const { baseUrl, close } = await startTestServer(app);
  try {
    const res = await fetch(`${baseUrl}/api/admin/custom-requests/${CUSTOM_REQ_ID}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-token' },
      body: JSON.stringify({ sellerId: SELLER_ID })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.whatsappNotification.sent, true);
    assert.equal(data.whatsappNotification.provider, 'webhook');
    assert.ok(data.sellerWhatsAppUrl.startsWith('https://wa.me/201099887766?text='));
    assert.equal(webhookCalls.length, 1);
    assert.equal(webhookCalls[0].body.event, 'seller_custom_request_assigned');
    assert.match(webhookCalls[0].body.message, /اكصدام أمامي أصلي/);
  } finally {
    await close();
  }
});
