import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.js';
import {
  EGYPT_GOVERNORATES,
  SHIPPING_STATUSES,
  buildMarketplaceWhatsAppLeadMessage,
  computeMonthlySellerRoi,
  extractVerifiedPhoneFromBuyerEmail,
  isValidEgyptianMobilePhone,
  normalizeEgyptianPhone,
  phonesMatch,
  validateGuestOrderPayload,
  validateLeadPayload,
  validateShippingUpdatePayload
} from '../src/features/orders/order-leads-shipping.js';

const ROOT_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const LISTING_ID = '11111111-1111-4111-8111-111111111111';
const SELLER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_SELLER_ID = '33333333-3333-4333-8333-333333333333';
const BUYER_A_ID = '44444444-4444-4444-8444-444444444444';
const BUYER_B_ID = '55555555-5555-4555-8555-555555555555';
const ADMIN_ID = '66666666-6666-4666-8666-666666666666';

function createMockSupabaseAdmin({ listings = [], sellerProfiles = [], buyerProfiles = [], orders = [], sellerLeads = [] } = {}) {
  const db = {
    listings: [...listings],
    seller_profiles: [...sellerProfiles],
    buyer_profiles: [...buyerProfiles],
    orders: [...orders],
    seller_leads: [...sellerLeads],
    admin_audit_logs: []
  };

  function makeQuery(tableName) {
    const state = {
      filters: [],
      mode: 'select',
      insertData: null,
      updateData: null,
      orderBy: null,
      limitVal: null,
      singleMode: null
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
        state.singleMode = 'maybeSingle';
        return execute();
      },
      single() {
        state.singleMode = 'single';
        return execute();
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      }
    };

    async function execute() {
      const table = db[tableName] || (db[tableName] = []);

      if (state.mode === 'insert') {
        const inserted = state.insertData.map(item => ({
          id: item.id || `aaaaaaaa-aaaa-4aaa-8aaa-${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}`,
          created_at: item.created_at || new Date().toISOString(),
          updated_at: item.updated_at || new Date().toISOString(),
          ...item
        }));
        table.push(...inserted);
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') {
          return { data: inserted[0] || null, error: null };
        }
        return { data: inserted, error: null };
      }

      let rows = table.filter(row => state.filters.every(fn => fn(row)));

      if (state.mode === 'update') {
        const updated = [];
        for (const row of rows) {
          Object.assign(row, state.updateData);
          updated.push({ ...row });
        }
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') {
          return { data: updated[0] || null, error: null };
        }
        return { data: updated, error: null };
      }

      if (state.orderBy) {
        const { col, ascending } = state.orderBy;
        rows = [...rows].sort((a, b) => {
          const av = String(a?.[col] || '');
          const bv = String(b?.[col] || '');
          return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (Number.isFinite(state.limitVal)) {
        rows = rows.slice(0, state.limitVal);
      }

      if (state.singleMode === 'single') {
        return { data: rows[0] || null, error: rows[0] ? null : { code: 'PGRST116', message: 'Not found' } };
      }
      if (state.singleMode === 'maybeSingle') {
        return { data: rows[0] || null, error: null };
      }
      return { data: rows.map(r => ({ ...r })), error: null };
    }

    return builder;
  }

  return {
    db,
    from(tableName) {
      return makeQuery(tableName);
    }
  };
}

async function startTestServer(app) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    close: () => new Promise(resolve => server.close(resolve))
  };
}

test('helper: covers all 27 Egyptian governorates and normalizes Egyptian mobile numbers', () => {
  assert.equal(EGYPT_GOVERNORATES.length, 27);
  assert.equal(normalizeEgyptianPhone('01012345678'), '01012345678');
  assert.equal(normalizeEgyptianPhone('+20 101 234 5678'), '01012345678');
  assert.equal(normalizeEgyptianPhone('00201012345678'), '01012345678');
  assert.equal(normalizeEgyptianPhone('٠١٠١٢٣٤٥٦٧٨'), '01012345678');
  assert.equal(phonesMatch('+201012345678', '01012345678'), true);
  assert.equal(phonesMatch('01012345678', '01199998888'), false);
  assert.equal(extractVerifiedPhoneFromBuyerEmail('1012345678@buyer-login.souqalasli.com'), '01012345678');

  // Strict Egyptian mobile validation (010 / 011 / 012 / 015, 11 digits)
  for (const valid of ['01012345678', '01112345678', '01212345678', '01512345678', '+20 101 234 5678', '00201012345678', '٠١٠١٢٣٤٥٦٧٨', '010-1234-5678']) {
    assert.equal(isValidEgyptianMobilePhone(valid), true, `expected valid Egyptian mobile: ${valid}`);
  }
  for (const invalid of ['', '1234567', '01312345678', '01412345678', '0101234567', '010123456789', '0223456789', '+15551234567', '01012345678abc']) {
    assert.equal(isValidEgyptianMobilePhone(invalid), false, `expected invalid Egyptian mobile: ${invalid}`);
  }
});

test('helper: builds exact Arabic WhatsApp lead message and computes current-month Seller ROI', () => {
  const msg = buildMarketplaceWhatsAppLeadMessage({
    partTitle: 'فانوس أمامي يمين',
    carFitment: 'تويوتا كورولا 2020',
    price: 4500
  });
  assert.equal(
    msg,
    'السلام عليكم، شفت القطعة دي على سوق الأصلي : فانوس أمامي يمين (تويوتا كورولا 2020) بسعر 4,500 جنيه — هل ما زالت متوفرة؟ ولو متاحة هثبّت الطلب على سوق الأصلي لتفعيل الفحص والضمان.'
  );

  const now = new Date('2026-12-04T10:00:00Z');
  const roi = computeMonthlySellerRoi({
    now,
    orders: [
      { id: '1', created_at: '2026-12-01T08:00:00Z' },
      { id: '2', created_at: '2026-12-03T14:00:00Z' },
      { id: '3', created_at: '2026-11-28T14:00:00Z' }
    ],
    leads: [
      { id: 'l1', lead_type: 'whatsapp', created_at: '2026-12-02T10:00:00Z' },
      { id: 'l2', lead_type: 'whatsapp', created_at: '2026-12-04T09:00:00Z' },
      { id: 'l3', lead_type: 'phone_call', created_at: '2026-12-04T09:30:00Z' },
      { id: 'l4', lead_type: 'phone_call', created_at: '2026-10-15T09:30:00Z' }
    ]
  });
  assert.equal(roi.orderRequests, 2);
  assert.equal(roi.whatsappClicks, 2);
  assert.equal(roi.phoneCallClicks, 1);
  assert.equal(roi.totalLeads, 5);
});

test('helper: validates guest orders, leads, and shipping updates strictly', () => {
  const validOrder = validateGuestOrderPayload({
    listingId: LISTING_ID,
    buyerName: 'أحمد حسن',
    buyerPhone: '+20 101 234 5678',
    governorate: 'القاهرة',
    addressNotes: 'مدينة نصر',
    quantity: 1
  });
  assert.equal(validOrder.valid, true);
  assert.equal(validOrder.value.buyerPhoneNormalized, '01012345678');
  assert.equal(validOrder.value.governorate, 'القاهرة');

  assert.equal(validateGuestOrderPayload({ listingId: LISTING_ID, buyerName: 'A', buyerPhone: '123', governorate: 'Unknown' }).valid, false);
  assert.equal(validateGuestOrderPayload({ listingId: LISTING_ID, buyerName: 'أحمد حسن', buyerPhone: '01312345678', governorate: 'القاهرة' }).valid, false);
  assert.equal(validateGuestOrderPayload({ listingId: LISTING_ID, buyerName: 'أحمد حسن', buyerPhone: '12345678', governorate: 'القاهرة' }).valid, false);
  assert.equal(validateGuestOrderPayload({ listingId: LISTING_ID, buyerName: 'أحمد حسن', buyerPhone: '010123456789', governorate: 'القاهرة' }).valid, false);
  assert.equal(validateLeadPayload({ seller_id: SELLER_ID, product_id: LISTING_ID, lead_type: 'whatsapp' }).valid, true);
  assert.equal(validateLeadPayload({ seller_id: SELLER_ID, lead_type: 'sms' }).valid, false);
  assert.equal(validateShippingUpdatePayload({ shippingStatus: 'in_transit', trackingCode: 'BOSTA-991' }).valid, true);
  assert.equal(validateShippingUpdatePayload({ shippingStatus: 'invalid_state' }).valid, false);
  assert.deepEqual(SHIPPING_STATUSES, ['pending_confirmation', 'ready_for_pickup', 'in_transit', 'delivered', 'cancelled']);
});

test('API integration: guest order -> later buyer signup claims by phone -> silent leads -> Seller ROI -> Admin Shipping Monitor', async () => {
  const mockAdmin = createMockSupabaseAdmin({
    listings: [
      {
        id: LISTING_ID,
        seller_id: SELLER_ID,
        part_name: 'طقم فرامل أمامي أصلي',
        part_number: '04465-02220',
        make: 'Toyota',
        model: 'Corolla',
        year: '2020',
        price: 3200,
        seller_name: 'مركز النجم',
        seller_contact: '01029988770',
        status: 'approved',
        is_available: true,
        track_inventory: true,
        quantity: 5,
        reserved_quantity: 0
      }
    ],
    sellerProfiles: [
      { id: SELLER_ID, store_name: 'مركز النجم', phone: '01029988770', is_verified: true, is_suspended: false }
    ],
    buyerProfiles: [
      { id: BUYER_A_ID, buyer_name: 'كريم علي', phone: '01012345678' },
      { id: BUYER_B_ID, buyer_name: 'سارة محمود', phone: '01199887766' }
    ]
  });

  const tokenMap = {
    'buyer-a-token': { uid: BUYER_A_ID, email: '1012345678@buyer-login.souqalasli.com', isAnonymous: false },
    'buyer-b-token': { uid: BUYER_B_ID, email: '1199887766@buyer-login.souqalasli.com', isAnonymous: false },
    'seller-token': { uid: SELLER_ID, email: 'seller@souqalasli.com', isAnonymous: false },
    'other-seller-token': { uid: OTHER_SELLER_ID, email: 'other@souqalasli.com', isAnonymous: false },
    'admin-token': { uid: ADMIN_ID, email: 'admin@souqalasli.com', isAnonymous: false }
  };

  const app = createApp({
    getAdminClient: () => mockAdmin,
    verifyIdToken: async (token) => {
      if (!tokenMap[token]) throw new Error('Invalid token');
      return tokenMap[token];
    },
    resolveAdmin: async (claims) => ({
      isAdmin: claims.uid === ADMIN_ID,
      role: claims.uid === ADMIN_ID ? 'super_admin' : null,
      email: claims.email
    }),
    logger: { info() {}, warn() {}, error() {} }
  });

  const { baseUrl, close } = await startTestServer(app);
  try {
    // 1. Unauthenticated guest order is rejected with 401
    const unauthOrderRes = await fetch(`${baseUrl}/api/orders/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        listingId: LISTING_ID,
        buyerName: 'كريم علي',
        buyerPhone: '+20 101 234 5678',
        governorate: 'الإسكندرية',
        addressNotes: 'سموحة - شارع فوزي معاذ',
        quantity: 1
      })
    });
    assert.equal(unauthOrderRes.status, 401);

    // 2. Authenticated buyer submits طلب شراء
    const orderRes = await fetch(`${baseUrl}/api/orders/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer buyer-a-token'
      },
      body: JSON.stringify({
        listingId: LISTING_ID,
        buyerName: 'كريم علي',
        buyerPhone: '+20 101 234 5678',
        governorate: 'الإسكندرية',
        addressNotes: 'سموحة - شارع فوزي معاذ',
        quantity: 1
      })
    });
    assert.equal(orderRes.status, 201);
    const orderData = await orderRes.json();
    assert.equal(orderData.order.buyerId, BUYER_A_ID);
    assert.equal(orderData.order.isGuestOrder, false);
    assert.equal(orderData.order.governorate, 'الإسكندرية');
    assert.equal(orderData.order.shippingStatus, 'pending_confirmation');
    assert.match(orderData.order.orderNumber, /^ORD-/);
    const createdOrderId = orderData.order.id;

    // 3. Different buyer (Buyer B) cannot see Buyer A's order
    const buyerBOrdersRes = await fetch(`${baseUrl}/api/buyer/orders`, {
      headers: { Authorization: 'Bearer buyer-b-token' }
    });
    assert.equal(buyerBOrdersRes.status, 200);
    const buyerBOrdersData = await buyerBOrdersRes.json();
    assert.equal(buyerBOrdersData.orders.length, 0);

    // 4. Buyer A views their order
    const buyerAOrdersRes = await fetch(`${baseUrl}/api/buyer/orders`, {
      headers: { Authorization: 'Bearer buyer-a-token' }
    });
    assert.equal(buyerAOrdersRes.status, 200);
    const buyerAOrdersData = await buyerAOrdersRes.json();
    assert.equal(buyerAOrdersData.orders.length, 1);
    assert.equal(buyerAOrdersData.orders[0].id, createdOrderId);
    assert.equal(buyerAOrdersData.orders[0].buyerId, BUYER_A_ID);
    assert.equal(buyerAOrdersData.orders[0].governorate, 'الإسكندرية');

    // 5. Silent lead tracking (zero-login WhatsApp & Direct Call)
    const waLeadRes = await fetch(`${baseUrl}/api/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seller_id: SELLER_ID,
        product_id: LISTING_ID,
        part_name: 'طقم فرامل أمامي أصلي',
        lead_type: 'whatsapp'
      })
    });
    assert.equal(waLeadRes.status, 202);

    const callLeadRes = await fetch(`${baseUrl}/api/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seller_id: SELLER_ID,
        product_id: LISTING_ID,
        part_name: 'طقم فرامل أمامي أصلي',
        lead_type: 'phone_call'
      })
    });
    assert.equal(callLeadRes.status, 202);

    // 5. Seller ROI stats returns exact monthly counts strictly scoped to SELLER_ID
    const roiRes = await fetch(`${baseUrl}/api/seller/roi-stats`, {
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(roiRes.status, 200);
    const roiData = await roiRes.json();
    assert.equal(roiData.orderRequests, 1);
    assert.equal(roiData.whatsappClicks, 1);
    assert.equal(roiData.phoneCallClicks, 1);

    const otherSellerRoiRes = await fetch(`${baseUrl}/api/seller/roi-stats`, {
      headers: { Authorization: 'Bearer other-seller-token' }
    });
    assert.equal(otherSellerRoiRes.status, 200);
    const otherSellerRoi = await otherSellerRoiRes.json();
    assert.equal(otherSellerRoi.orderRequests, 0);
    assert.equal(otherSellerRoi.whatsappClicks, 0);
    assert.equal(otherSellerRoi.phoneCallClicks, 0);

    // 6. Seller can only mark their own accepted order as shipped
    const sellerShipUrl = `${baseUrl}/api/seller/orders/${createdOrderId}/shipping`;
    const pendingShipRes = await fetch(sellerShipUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer seller-token' },
      body: JSON.stringify({ shippingStatus: 'in_transit' })
    });
    assert.equal(pendingShipRes.status, 409, 'pending orders cannot be shipped');

    const orderRow = mockAdmin.db.orders.find(row => row.id === createdOrderId);
    orderRow.status = 'accepted';

    const otherSellerShipRes = await fetch(sellerShipUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer other-seller-token' },
      body: JSON.stringify({ shippingStatus: 'in_transit' })
    });
    assert.equal(otherSellerShipRes.status, 403, 'other sellers cannot ship this order');

    const unsupportedShipRes = await fetch(sellerShipUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer seller-token' },
      body: JSON.stringify({ shippingStatus: 'delivered' })
    });
    assert.equal(unsupportedShipRes.status, 400, 'only in_transit is accepted by the seller shipping action');

    const sellerShipRes = await fetch(sellerShipUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer seller-token' },
      body: JSON.stringify({ shippingStatus: 'in_transit' })
    });
    assert.equal(sellerShipRes.status, 200);
    const sellerShipData = await sellerShipRes.json();
    assert.equal(sellerShipData.order.shippingStatus, 'in_transit');

    // 7. Admin Shipping Monitor rejects non-admin & lets admin inspect + update shipping status/tracking/notes
    const forbiddenShipping = await fetch(`${baseUrl}/api/admin/shipping-orders`, {
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(forbiddenShipping.status, 403);

    const adminListRes = await fetch(`${baseUrl}/api/admin/shipping-orders?governorate=${encodeURIComponent('الإسكندرية')}`, {
      headers: { Authorization: 'Bearer admin-token' }
    });
    assert.equal(adminListRes.status, 200);
    const adminListData = await adminListRes.json();
    assert.equal(adminListData.orders.length, 1);
    assert.equal(adminListData.orders[0].sellerPhone, '01029988770');

    const patchRes = await fetch(`${baseUrl}/api/admin/orders/${createdOrderId}/shipping`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-token'
      },
      body: JSON.stringify({
        shippingStatus: 'in_transit',
        trackingCode: 'BOSTA-EG-55102',
        monitoringNotes: 'Picked up from Herafyeen, ETA tomorrow 2PM'
      })
    });
    assert.equal(patchRes.status, 200);
    const patchData = await patchRes.json();
    assert.equal(patchData.order.shippingStatus, 'in_transit');
    assert.equal(patchData.order.trackingCode, 'BOSTA-EG-55102');
    assert.equal(patchData.order.monitoringNotes, 'Picked up from Herafyeen, ETA tomorrow 2PM');
  } finally {
    await close();
  }
});

test('API integration: Idempotency-Key prevents duplicate orders on retry', async () => {
  const mockAdmin = createMockSupabaseAdmin({
    listings: [
      {
        id: LISTING_ID,
        seller_id: SELLER_ID,
        part_name: 'طقم فرامل أمامي أصلي',
        part_number: '04465-02220',
        make: 'Toyota',
        model: 'Corolla',
        year: '2020',
        price: 3200,
        seller_name: 'مركز النجم',
        seller_contact: '01029988770',
        status: 'approved',
        is_available: true,
        track_inventory: true,
        quantity: 5,
        reserved_quantity: 0
      }
    ],
    sellerProfiles: [
      { id: SELLER_ID, store_name: 'مركز النجم', phone: '01029988770', is_verified: true, is_suspended: false }
    ],
    buyerProfiles: [
      { id: BUYER_A_ID, buyer_name: 'كريم علي', phone: '01012345678' }
    ]
  });

  const tokenMap = {
    'buyer-a-token': { uid: BUYER_A_ID, email: '1012345678@buyer-login.souqalasli.com', isAnonymous: false }
  };

  const app = createApp({
    getAdminClient: () => mockAdmin,
    verifyIdToken: async (token) => {
      if (!tokenMap[token]) throw new Error('Invalid token');
      return tokenMap[token];
    },
    resolveAdmin: async (claims) => ({
      isAdmin: claims.uid === ADMIN_ID,
      role: claims.uid === ADMIN_ID ? 'super_admin' : null,
      email: claims.email
    }),
    logger: { info() {}, warn() {}, error() {} }
  });

  const { baseUrl, close } = await startTestServer(app);
  try {
    const orderPayload = {
      listingId: LISTING_ID,
      buyerName: 'كريم علي',
      buyerPhone: '+20 101 234 5678',
      governorate: 'الإسكندرية',
      addressNotes: 'سموحة - شارع فوزي معاذ',
      quantity: 1
    };

    const idempotencyKey = 'idemp-test-key-001';

    // First request with Idempotency-Key
    const firstRes = await fetch(`${baseUrl}/api/orders/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer buyer-a-token',
        'Idempotency-Key': idempotencyKey
      },
      body: JSON.stringify(orderPayload)
    });
    assert.equal(firstRes.status, 201, 'first request should return 201');
    const firstData = await firstRes.json();
    const firstOrderId = firstData.order.id;
    assert.ok(firstOrderId, 'first response should include an order id');
    assert.match(firstData.order.orderNumber, /^ORD-/);

    // Retry with same Idempotency-Key (simulates network timeout retry)
    const retryRes = await fetch(`${baseUrl}/api/orders/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer buyer-a-token',
        'Idempotency-Key': idempotencyKey
      },
      body: JSON.stringify(orderPayload)
    });
    assert.equal(retryRes.status, 201, 'retry with same key should return 201');
    const retryData = await retryRes.json();
    assert.equal(retryData.order.id, firstOrderId, 'retry must return the SAME order id (no duplicate)');
    assert.equal(retryData.order.orderNumber, firstData.order.orderNumber);

    // Different Idempotency-Key creates a new order
    const newKeyRes = await fetch(`${baseUrl}/api/orders/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer buyer-a-token',
        'Idempotency-Key': 'idemp-test-key-002'
      },
      body: JSON.stringify(orderPayload)
    });
    assert.equal(newKeyRes.status, 201, 'new key should create a new order');
    const newKeyData = await newKeyRes.json();
    assert.notEqual(newKeyData.order.id, firstOrderId, 'different key must create a different order');

    // Missing Idempotency-Key still works (creates a new order)
    const noKeyRes = await fetch(`${baseUrl}/api/orders/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer buyer-a-token'
      },
      body: JSON.stringify(orderPayload)
    });
    assert.equal(noKeyRes.status, 201, 'missing key should still create an order');
    const noKeyData = await noKeyRes.json();
    assert.notEqual(noKeyData.order.id, firstOrderId, 'no key must create a different order');
  } finally {
    await close();
  }
});

test('UI structure: Product CTA hierarchy, Seller ROI row, and English-only Admin Shipping Monitor', () => {
  const productHtml = `${fs.readFileSync(path.join(ROOT_DIR, 'product_info_page', 'code.html'), 'utf8')}\n${fs.readFileSync(path.join(ROOT_DIR, 'src', 'features', 'listings', 'product-info.page.js'), 'utf8')}`;
  const orderBtnIndex = productHtml.indexOf('id="request-order-open"');
  const waBtnIndex = productHtml.indexOf('id="detail-whatsapp-btn"');
  const telBtnIndex = productHtml.indexOf('id="detail-tel-btn"');
  assert.ok(orderBtnIndex > 0 && waBtnIndex > orderBtnIndex && telBtnIndex > waBtnIndex, 'طلب شراء must appear above WhatsApp and Direct Call');
  assert.ok(productHtml.includes('shopping_bag'), 'Primary CTA should use shopping_bag icon');
  assert.ok(productHtml.includes('عاين صور وفيديو القطعة الفعلية من التاجر أولاً، ثم أكّد طلبك قبل الشحن'), 'Primary CTA helper line missing');
  assert.ok(productHtml.includes('متاح الشحن لكافة محافظات مصر تحت إشراف ومتابعة المنصة'), 'Monitored shipping footer missing');
  assert.ok(productHtml.includes('fill="#25D366"'), 'WhatsApp button should render green #25D366 icon inside outlined secondary button');
  assert.ok(productHtml.includes('id="buyer-order-governorate"'), 'Order modal must include governorate dropdown');
  assert.ok(productHtml.includes('id="detail-phone-copy-toast"'), 'Desktop direct-call copy popover missing');
  assert.ok(productHtml.includes('id="detail-phone-toast-order-btn"'), 'Desktop phone copy toast website-order CTA missing');
  assert.ok(productHtml.includes('id="post-contact-order-reminder"'), 'Post-contact website-order reminder banner missing');
  assert.ok(productHtml.includes('id="seller-contact-protection-modal"'), 'Pre-contact website-deal protection modal missing');
  assert.ok(productHtml.includes('خطوة واحدة لطلب صور القطعة وتأكيد طلبك'), 'Auth modal title missing');
  assert.ok(!productHtml.includes('redirectToBuyerAccount()'), 'Login redirect wall must be removed from طلب شراء');

  const sellerHtml = fs.readFileSync(path.join(ROOT_DIR, 'seller_dashboard', 'code.html'), 'utf8');
  assert.ok(sellerHtml.includes('نتائجك هذا الشهر (إحصائيات الطلبات والتواصل)'));
  assert.ok(sellerHtml.includes('id="seller-roi-orders"'));
  assert.ok(sellerHtml.includes('id="seller-roi-whatsapp"'));
  assert.ok(sellerHtml.includes('id="seller-roi-calls"'));

  const adminHtml = fs.readFileSync(path.join(ROOT_DIR, 'admin', 'code.html'), 'utf8');
  assert.ok(adminHtml.includes('data-admin-tab="shipping-monitor"'));
  assert.ok(adminHtml.includes('data-admin-panel="shipping-monitor"'));
  assert.ok(adminHtml.includes('id="shipping-governorate-filter"'));
  assert.equal(/[\u0600-\u06FF]/.test(adminHtml), false, 'admin/code.html must stay 100% English-only');
});
