import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createApp, resolveSiteOrigin } from '../server.js';
import {
  MAX_INSPECTION_PHOTOS,
  MAX_LISTING_PHOTOS,
  buildBuyerProofWhatsAppShareUrl,
  buildWorkerWhatsAppShareUrl,
  getVisualStatusMeta,
  isSimilarSellerListing,
  mergeListingPhotoUrls,
  normalizeVisualStatus,
  sanitizeInspectionMediaUrl,
  validateBuyerProofDecisionPayload,
  validateInspectionSubmissionPayload
} from '../src/features/orders/order-visual-proof.js';
import {
  PROOF_TOKEN_PURPOSES,
  signOrderCapabilityToken,
  verifyOrderCapabilityToken
} from '../src/features/orders/server/order-proof-tokens.js';

const ROOT_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const LISTING_ID = '11111111-1111-4111-8111-111111111111';
const SELLER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_SELLER_ID = '33333333-3333-4333-8333-333333333333';
const BUYER_A_ID = '44444444-4444-4444-8444-444444444444';
const BUYER_B_ID = '55555555-5555-4555-8555-555555555555';

// Legitimate inspection-media URL as handed out by /api/order-capture/presign
// (Supabase Storage public URL bound to the order's object key).
const proofPhotoUrl = (orderId, name) =>
  `https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/order-inspection-media/order-proofs/${orderId}/${name}`;

const TINY_JPEG_DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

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
      upsert(payload) {
        state.mode = 'upsert';
        state.insertData = [payload];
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

      if (state.mode === 'upsert') {
        const row = state.insertData[0];
        const existing = table.find(item => item.governorate === row.governorate && item.package_size === row.package_size);
        if (existing) Object.assign(existing, row);
        else table.push({ ...row });
        return { data: null, error: null };
      }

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

test('tokens: signs, verifies, and rejects tampered, expired, or wrong-purpose capability tokens', () => {
  const env = { ORDER_TOKEN_SECRET: 'unit-test-order-proof-secret-32chars' };
  const orderId = 'aaaaaaaa-aaaa-4aaa-8aaa-111111111111';

  const workerToken = signOrderCapabilityToken({
    orderId,
    sellerId: SELLER_ID,
    purpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE,
    ttlMs: 60_000,
    env
  });

  const okWorker = verifyOrderCapabilityToken(workerToken, {
    expectedPurpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE,
    env
  });
  assert.equal(okWorker.valid, true);
  assert.equal(okWorker.payload.orderId, orderId);
  const wrongPurpose = verifyOrderCapabilityToken(workerToken, {
    expectedPurpose: PROOF_TOKEN_PURPOSES.BUYER_PROOF,
    env
  });
  assert.equal(wrongPurpose.valid, false);
  const tampered = `${workerToken.slice(0, -4)}zzzz`;
  assert.equal(verifyOrderCapabilityToken(tampered, { expectedPurpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, env }).valid, false);
  const expiredToken = signOrderCapabilityToken({
    orderId,
    sellerId: SELLER_ID,
    purpose: PROOF_TOKEN_PURPOSES.BUYER_PROOF,
    ttlMs: 60_000,
    now: Date.now() - 120_000,
    env
  });
  assert.equal(verifyOrderCapabilityToken(expiredToken, { expectedPurpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, env }).valid, false);
});

test('manual test checkout saves packages, records payment and shipment, and stays isolated and opt-in', async () => {
    const orderId = 'aaaaaaaa-aaaa-4aaa-8aaa-111111111111';
    const env = { NODE_ENV: 'production', PROTOTYPE_CHECKOUT_ENABLED: 'true', ORDER_TOKEN_SECRET: 'unit-test-order-proof-secret-32chars' };
    const mock = createMockSupabaseAdmin({ orders: [{
      id: orderId, seller_id: SELLER_ID, buyer_id: BUYER_A_ID, status: 'pending', visual_status: 'awaiting_capture',
      shipping_status: 'pending_confirmation', governorate: 'الجيزة', listing_price: 125.5, quantity: 2,
      inspection_photos: [], inspection_video_url: ''
    }] });
    mock.db.demo_checkout_orders = [];
    mock.db.demo_shipping_rates = [];
    mock.rpc = async (name, args) => {
      const order = mock.db.orders[0];
      let demo = mock.db.demo_checkout_orders[0];
      const denied = () => ({ error: { code: 'P0001', message: 'invalid transition' } });
      if (name === 'demo_submit_proof') {
        if (demo?.paid_at) return denied();
        const keepApproval = order.visual_status === 'buyer_approved'
          && JSON.stringify(order.inspection_photos) === JSON.stringify(args.p_photos)
          && order.inspection_video_url === args.p_video;
        order.visual_status = keepApproval ? 'buyer_approved' : 'pending_buyer_approval';
        order.inspection_photos = args.p_photos;
        order.inspection_video_url = args.p_video;
        demo = { order_id: orderId, package_size: args.p_package_size, paid_at: null };
        mock.db.demo_checkout_orders.splice(0, 1, demo);
      } else if (name === 'demo_decide_proof') {
        if (!demo) return { error: { code: 'P0001', details: 'CHECKOUT_PACKAGE_REQUIRED' } };
        if (order.visual_status === (args.p_decision === 'approve' ? 'buyer_approved' : 'reshoot_requested')) return { error: null };
        if (order.visual_status !== 'pending_buyer_approval') return denied();
        order.visual_status = args.p_decision === 'approve' ? 'buyer_approved' : 'reshoot_requested';
      } else if (name === 'demo_pay_order') {
        const rate = mock.db.demo_shipping_rates.find(r => r.governorate === args.p_governorate && r.package_size === demo?.package_size);
        if (!rate || order.visual_status !== 'buyer_approved' || args.p_expected_product !== 25100 || args.p_expected_shipping !== rate.amount_piasters) return denied();
        Object.assign(demo, { paid_at: demo.paid_at || new Date().toISOString(), product_piasters: 25100, shipping_piasters: rate.amount_piasters, payment_method: args.p_method });
      } else if (name === 'demo_link_shipment') {
        if (args.p_seller_id !== SELLER_ID || !demo?.paid_at) return denied();
        if (demo.shipment_started_at && demo.tracking_number !== args.p_tracking_number) return denied();
        demo.shipment_started_at = demo.shipment_started_at || new Date().toISOString();
        demo.tracking_number = args.p_tracking_number;
      } else throw new Error(`Unexpected RPC ${name}`);
      return { error: null };
    };
    const app = createApp({
      env, getAdminClient: () => mock, verifyIdToken: async token => ({ uid: token }),
      resolveAdmin: async claims => ({ isAdmin: claims.uid === 'admin', role: claims.uid === 'admin' ? 'admin' : null }), logger: { error() {}, warn() {}, info() {} }
    });
    const { baseUrl, close } = await startTestServer(app);
    const worker = signOrderCapabilityToken({ orderId, sellerId: SELLER_ID, purpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, env });
    const buyer = signOrderCapabilityToken({ orderId, sellerId: SELLER_ID, purpose: PROOF_TOKEN_PURPOSES.BUYER_PROOF, env });
    const post = (url, body, bearer) => fetch(`${baseUrl}${url}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify(body)
    });
    try {
      assert.equal((await (await fetch(`${baseUrl}/api/demo-checkout/config`)).json()).enabled, true);
      let res = await post('/api/order-capture/submit', { token: worker, photos: [proofPhotoUrl(orderId, '1.jpg'), proofPhotoUrl(orderId, '2.jpg')] });
      assert.equal(res.status, 400);
      res = await post('/api/order-capture/submit', { token: worker, photos: [proofPhotoUrl(orderId, '1.jpg'), proofPhotoUrl(orderId, '2.jpg')], packageSize: 'small' });
      assert.equal(res.status, 200);
      const saved = await res.json();
      assert.equal(saved.demo.packageSize, 'small');
      assert.equal(saved.order.inspectionPhotos.length, 2);
      assert.equal(saved.order.listingPrice, undefined, 'worker response must not expose price');
      res = await post('/api/seller/orders/' + orderId + '/capture-link', {}, SELLER_ID);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).demo.packageSize, 'small', 'seller reopening sees stored package size');
      res = await fetch(`${baseUrl}/api/order-capture?token=${encodeURIComponent(worker)}`);
      const workerCapture = await res.json();
      assert.equal(workerCapture.demo.packageSize, 'small', 'worker reopening sees stored package size');
      assert.equal(workerCapture.demo.productPiasters, undefined, 'worker must not receive payment details');
      res = await post('/api/order-capture/submit', { token: worker, photos: saved.order.inspectionPhotos, packageSize: 'large' });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).demo.packageSize, 'large', 'size can change without new photos');
      res = await post('/api/order-capture/submit', { token: worker, photos: saved.order.inspectionPhotos, packageSize: 'small' });
      assert.equal(res.status, 200);
      const savedCheckout = mock.db.demo_checkout_orders.pop();
      res = await post('/api/order-proof/decision', { token: buyer, decision: 'approve' });
      assert.equal(res.status, 409);
      assert.match((await res.json()).error, /اختيار حجم الطرد وحفظ صور/);
      mock.db.demo_checkout_orders.push(savedCheckout);
      res = await post('/api/order-proof/decision', { token: buyer, decision: 'approve' });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).demo.shippingPiasters, null);
      res = await post('/api/order-proof/decision', { token: buyer, decision: 'approve' });
      assert.equal(res.status, 200, 'repeated approval is safe');
      res = await post('/api/order-capture/submit', { token: worker, photos: saved.order.inspectionPhotos, packageSize: 'small' });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).order.visualStatus, 'buyer_approved', 'package-only save preserves approval');
      assert.equal(mock.db.orders[0].shipping_status, 'pending_confirmation');
      res = await post('/api/demo-checkout/pay', { token: buyer, method: 'visa', productPiasters: 25100, shippingPiasters: 5000 });
      assert.equal(res.status, 409);
      let rateRes = await fetch(`${baseUrl}/api/admin/demo-shipping-rates`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SELLER_ID}` },
        body: JSON.stringify({ governorate: 'giza', packageSize: 'small', amountPiasters: 5000 })
      });
      assert.equal(rateRes.status, 403);
      rateRes = await fetch(`${baseUrl}/api/admin/demo-shipping-rates`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin' },
        body: JSON.stringify({ governorate: 'giza', packageSize: 'small', amountPiasters: 5000 })
      });
      assert.equal(rateRes.status, 200);
      res = await fetch(`${baseUrl}/api/order-proof?token=${encodeURIComponent(buyer)}`);
      const quote = (await res.json()).demo;
      assert.equal(quote.productPiasters, 25100);
      assert.equal(quote.shippingPiasters, 5000);
      res = await post('/api/demo-checkout/pay', { token: worker, method: 'visa', productPiasters: 25100, shippingPiasters: 5000 });
      assert.equal(res.status, 401);
      res = await post('/api/demo-checkout/pay', { token: buyer, method: 'visa', productPiasters: 25100, shippingPiasters: 4900 });
      assert.equal(res.status, 409);
      res = await post('/api/seller/orders/' + orderId + '/demo-shipment', { trackingNumber: 'DEMO-TEST-123' }, SELLER_ID);
      assert.equal(res.status, 409);
      res = await post('/api/demo-checkout/pay', { token: buyer, method: 'visa', productPiasters: 25100, shippingPiasters: 5000 });
      assert.equal(res.status, 200);
      assert.ok((await res.json()).demo.paidAt);
      res = await fetch(`${baseUrl}/api/buyer/orders`, { headers: { Authorization: `Bearer ${BUYER_A_ID}` } });
      assert.equal(res.status, 200);
      assert.ok((await res.json()).orders[0].manualCheckout.paidAt, 'buyer order list shows paid state');
      res = await post('/api/seller/orders/' + orderId + '/demo-shipment', { trackingNumber: 'DEMO-TEST-123' }, OTHER_SELLER_ID);
      assert.equal(res.status, 409);
      res = await post('/api/seller/orders/' + orderId + '/demo-shipment', { trackingNumber: '<invalid>' }, SELLER_ID);
      assert.equal(res.status, 400);
      res = await post('/api/seller/orders/' + orderId + '/demo-shipment', { trackingNumber: ' ship-1234567 ' }, SELLER_ID);
      assert.equal(res.status, 200);
      const shipped = (await res.json()).demo;
      assert.equal(shipped.trackingNumber, 'SHIP-1234567');
      assert.equal(shipped.trackingStatus, 'in_transit', 'clicking shipped takes effect immediately');
      res = await fetch(`${baseUrl}/api/seller/roi-stats`, { headers: { Authorization: `Bearer ${SELLER_ID}` } });
      assert.equal(res.status, 200);
      assert.ok((await res.json()).visualMetaByOrderId[orderId].manualCheckout.shipmentStartedAt, 'seller order list shows shipped state');
      res = await fetch(`${baseUrl}/api/buyer/orders`, { headers: { Authorization: `Bearer ${BUYER_A_ID}` } });
      assert.equal(res.status, 200);
      assert.ok((await res.json()).orders[0].manualCheckout.shipmentStartedAt, 'buyer order list shows shipped state');
      res = await post('/api/seller/orders/' + orderId + '/demo-shipment', { trackingNumber: 'SHIP-1234567' }, SELLER_ID);
      assert.equal(res.status, 200);
      res = await post('/api/seller/orders/' + orderId + '/demo-shipment', { trackingNumber: 'DEMO-OTHER' }, SELLER_ID);
      assert.equal(res.status, 409);
      mock.db.demo_checkout_orders[0].shipment_started_at = '2020-01-01T00:00:00Z';
      res = await fetch(`${baseUrl}/api/order-proof?token=${encodeURIComponent(buyer)}`);
      const tracking = (await res.json()).demo;
      assert.equal(tracking.trackingNumber, 'SHIP-1234567');
      assert.equal(tracking.trackingStatus, 'in_transit', 'elapsed time must never invent a delivery');
      Object.assign(mock.db.demo_checkout_orders[0], { shipment_started_at: null, tracking_number: null });
      res = await post('/api/seller/orders/' + orderId + '/demo-shipment', {}, SELLER_ID);
      assert.equal(res.status, 200, 'seller can confirm shipment without a tracking number');
      const withoutTracking = (await res.json()).demo;
      assert.ok(withoutTracking.shipmentStartedAt);
      assert.equal(withoutTracking.trackingNumber, null, 'no fabricated tracking number');
      assert.equal(withoutTracking.trackingStatus, 'in_transit');
      res = await post('/api/order-capture/submit', { token: worker, photos: saved.order.inspectionPhotos, packageSize: 'large' });
      assert.equal(res.status, 409, 'paid totals cannot be changed through package saving');
      assert.equal(mock.db.orders[0].shipping_status, 'pending_confirmation');
    } finally { await close(); }
    const prod = await startTestServer(createApp({ env: { ...env, PROTOTYPE_CHECKOUT_ENABLED: 'false' } }));
    try {
      assert.equal((await (await fetch(`${prod.baseUrl}/api/demo-checkout/config`)).json()).enabled, false);
      assert.equal((await fetch(`${prod.baseUrl}/api/demo-checkout/pay`, { method: 'POST' })).status, 404);
    } finally { await prod.close(); }
});

test('helpers: sanitizes media URLs, limits photo count, validates decisions, and builds WhatsApp share links', () => {
  assert.equal(normalizeVisualStatus('unknown'), 'awaiting_capture');
  assert.equal(getVisualStatusMeta('pending_buyer_approval').id, 'pending_buyer_approval');

  assert.equal(sanitizeInspectionMediaUrl('https://cdn.example.com/part.jpg'), 'https://cdn.example.com/part.jpg');
  assert.equal(sanitizeInspectionMediaUrl(TINY_JPEG_DATA_URL), TINY_JPEG_DATA_URL);
  assert.equal(sanitizeInspectionMediaUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeInspectionMediaUrl('data:image/svg+xml;base64,PHN2Zz4='), '');

  // Submission media is bound to the app's own upload storage (H4): arbitrary
  // https hosts are rejected even though the display sanitiser above keeps
  // rendering previously stored media.
  const mediaPolicy = {
    allowedUrlPrefixes: ['https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/order-inspection-media/order-proofs/order-1/'],
    cloudinary: { cloudName: 'souq-test', folder: 'souq-alasli/listings' }
  };
  const storedPhoto = 'https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/order-inspection-media/order-proofs/order-1/p1.jpg';
  const storedVideo = 'https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/order-inspection-media/order-proofs/order-1/v1.mp4';
  assert.equal(validateInspectionSubmissionPayload({ photos: [], videoUrl: '' }, mediaPolicy).valid, false);
  assert.equal(validateInspectionSubmissionPayload({ photos: ['https://cdn.example.com/p1.jpg', 'https://cdn.example.com/p2.jpg'], videoUrl: '' }, mediaPolicy).valid, false, 'arbitrary https host must be rejected');
  assert.equal(validateInspectionSubmissionPayload({ photos: [], videoUrl: 'https://evil.example.com/v1.mp4' }, mediaPolicy).valid, false);
  assert.equal(validateInspectionSubmissionPayload({ photos: ['/local/p1.jpg', '/local/p2.jpg'] }, mediaPolicy).valid, false, 'relative paths are not upload storage');
  assert.equal(validateInspectionSubmissionPayload({ photos: [storedPhoto], videoUrl: '' }, mediaPolicy).valid, false);
  assert.equal(validateInspectionSubmissionPayload({ photos: [], videoUrl: storedVideo }, mediaPolicy).valid, true);
  assert.equal(validateInspectionSubmissionPayload({ photos: [storedPhoto], videoUrl: storedVideo }, mediaPolicy).valid, true);
  assert.equal(validateInspectionSubmissionPayload({
    photos: ['https://res.cloudinary.com/souq-test/image/upload/v123/souq-alasli/listings/abc.jpg', TINY_JPEG_DATA_URL]
  }, mediaPolicy).valid, true, 'configured Cloudinary cloud+folder is legitimate');
  assert.equal(validateInspectionSubmissionPayload({
    photos: ['https://res.cloudinary.com/other-cloud/image/upload/v123/souq-alasli/listings/abc.jpg', TINY_JPEG_DATA_URL]
  }, mediaPolicy).valid, false, 'a different Cloudinary cloud is not');
  assert.equal(validateInspectionSubmissionPayload({
    photos: new Array(MAX_INSPECTION_PHOTOS + 1).fill(storedPhoto)
  }, mediaPolicy).valid, false);
  // Already-stored legacy media may be resubmitted unchanged (package-only save).
  assert.equal(validateInspectionSubmissionPayload(
    { photos: ['https://legacy.example.com/old1.jpg', 'https://legacy.example.com/old2.jpg'] },
    { ...mediaPolicy, allowedExactUrls: ['https://legacy.example.com/old1.jpg', 'https://legacy.example.com/old2.jpg'] }
  ).valid, true);

  const validSub = validateInspectionSubmissionPayload({
    photos: [storedPhoto, TINY_JPEG_DATA_URL],
    workerName: 'محمد المخزن'
  }, mediaPolicy);
  assert.equal(validSub.valid, true);
  assert.equal(validSub.value.photos.length, 2);
  assert.equal(validSub.value.workerName, 'محمد المخزن');

  assert.equal(validateBuyerProofDecisionPayload({ decision: 'approve' }).value.visualStatus, 'buyer_approved');
  assert.equal(validateBuyerProofDecisionPayload({ decision: 'reshoot' }).value.visualStatus, 'reshoot_requested');
  assert.equal(validateBuyerProofDecisionPayload({ decision: 'unknown' }).valid, false);

  const workerWa = buildWorkerWhatsAppShareUrl({
    order: { orderNumber: 'ORD-2026-1001', partName: 'باب أمامي يمين', listingMake: 'toyota', listingModel: 'corolla', listingPosition: 'أمامي يمين', quantity: 1 },
    captureUrl: 'https://souqalasli.com/order_capture?token=abc'
  });
  assert.ok(workerWa.startsWith('https://wa.me/?text='));

  const buyerWa = buildBuyerProofWhatsAppShareUrl({
    order: { orderNumber: 'ORD-2026-1001', partName: 'باب أمامي يمين', buyerContact: '01012345678' },
    proofUrl: 'https://souqalasli.com/order_proof?token=xyz'
  });
  assert.ok(buyerWa.startsWith('https://wa.me/201012345678?text='));
});

test('helpers: matches similar seller listings accurately and merges up to MAX_LISTING_PHOTOS without duplicates', () => {
  const source = {
    id: LISTING_ID,
    seller_id: SELLER_ID,
    make: 'Toyota',
    model: 'Corolla',
    subcategory: 'doors',
    position: 'أمامي يمين',
    part_name: 'باب أمامي يمين',
    part_number: '67001-02440'
  };

  assert.equal(isSimilarSellerListing(source, { ...source }), true);
  assert.equal(isSimilarSellerListing(source, {
    id: '66666666-6666-4666-8666-666666666666',
    seller_id: SELLER_ID,
    make: 'toyota',
    model: 'corolla',
    subcategory: 'doors',
    position: 'أمامي يمين',
    part_name: 'باب أمامي يمين استيراد أبيض'
  }), true);

  // Different seller must never match
  assert.equal(isSimilarSellerListing(source, {
    id: '77777777-7777-4777-8777-777777777777',
    seller_id: OTHER_SELLER_ID,
    make: 'Toyota',
    model: 'Corolla',
    subcategory: 'doors',
    position: 'أمامي يمين'
  }), false);

  // Different position (left vs right) must not match
  assert.equal(isSimilarSellerListing(source, {
    id: '88888888-8888-4888-8888-888888888888',
    seller_id: SELLER_ID,
    make: 'Toyota',
    model: 'Corolla',
    subcategory: 'doors',
    position: 'أمامي شمال'
  }), false);

  // Different model or subcategory must not match
  assert.equal(isSimilarSellerListing(source, {
    id: '99999999-9999-4999-8999-999999999999',
    seller_id: SELLER_ID,
    make: 'Toyota',
    model: 'Camry',
    subcategory: 'doors',
    position: 'أمامي يمين'
  }), false);

  const merged = mergeListingPhotoUrls(
    ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg'],
    [
      'https://cdn.example.com/2.jpg',
      'https://cdn.example.com/3.jpg',
      'https://cdn.example.com/4.jpg',
      'https://cdn.example.com/5.jpg',
      'https://cdn.example.com/6.jpg'
    ],
    MAX_LISTING_PHOTOS
  );
  assert.equal(merged.added, true);
  assert.equal(merged.addedCount, 3);
  assert.equal(merged.photoUrls.length, MAX_LISTING_PHOTOS);
});

const SIMILAR_LISTING_ID = '11111111-1111-4111-8111-222222222222';
const DIFFERENT_LISTING_ID = '11111111-1111-4111-8111-333333333333';
const OTHER_SELLER_LISTING_ID = '11111111-1111-4111-8111-444444444444';

test('API integration: Seller capture link -> PII-redacted worker upload -> Buyer proof inspection & approval -> Promote photo (similar default vs listing only)', async () => {
  const mockAdmin = createMockSupabaseAdmin({
    listings: [
      {
        id: LISTING_ID,
        seller_id: SELLER_ID,
        part_name: 'باب أمامي يمين استيراد',
        part_number: '67001-02440',
        make: 'Toyota',
        model: 'Corolla',
        year: '2018',
        subcategory: 'doors',
        position: 'أمامي يمين',
        price: 6500,
        photo_urls: [],
        seller_name: 'أولاد الحاج',
        seller_contact: '01029988770',
        status: 'approved',
        is_available: true,
        track_inventory: false,
        quantity: 3,
        reserved_quantity: 0
      },
      {
        id: SIMILAR_LISTING_ID,
        seller_id: SELLER_ID,
        part_name: 'باب أمامي يمين كورولا فابريكة',
        part_number: '67001-02440',
        make: 'Toyota',
        model: 'Corolla',
        year: '2019',
        subcategory: 'doors',
        position: 'أمامي يمين',
        price: 6800,
        photo_urls: [],
        seller_name: 'أولاد الحاج',
        seller_contact: '01029988770',
        status: 'approved',
        is_available: true,
        track_inventory: false,
        quantity: 2,
        reserved_quantity: 0
      },
      {
        id: DIFFERENT_LISTING_ID,
        seller_id: SELLER_ID,
        part_name: 'باب أمامي شمال كورولا',
        part_number: '67002-02440',
        make: 'Toyota',
        model: 'Corolla',
        year: '2018',
        subcategory: 'doors',
        position: 'أمامي شمال',
        price: 6500,
        photo_urls: [],
        seller_name: 'أولاد الحاج',
        seller_contact: '01029988770',
        status: 'approved',
        is_available: true,
        track_inventory: false,
        quantity: 1,
        reserved_quantity: 0
      },
      {
        id: OTHER_SELLER_LISTING_ID,
        seller_id: OTHER_SELLER_ID,
        part_name: 'باب أمامي يمين استيراد',
        part_number: '67001-02440',
        make: 'Toyota',
        model: 'Corolla',
        year: '2018',
        subcategory: 'doors',
        position: 'أمامي يمين',
        price: 6400,
        photo_urls: [],
        seller_name: 'متجر آخر',
        seller_contact: '01111111111',
        status: 'approved',
        is_available: true,
        track_inventory: false,
        quantity: 1,
        reserved_quantity: 0
      }
    ],
    sellerProfiles: [
      { id: SELLER_ID, store_name: 'أولاد الحاج', phone: '01029988770', is_verified: true, is_suspended: false }
    ],
    buyerProfiles: [
      { id: BUYER_A_ID, buyer_name: 'طارق نبيل', phone: '01012345678' },
      { id: BUYER_B_ID, buyer_name: 'منى عادل', phone: '01199887766' }
    ]
  });

  const tokenMap = {
    'buyer-a-token': { uid: BUYER_A_ID, email: '1012345678@buyer-login.souqalasli.com', isAnonymous: false },
    'buyer-b-token': { uid: BUYER_B_ID, email: '1199887766@buyer-login.souqalasli.com', isAnonymous: false },
    'seller-token': { uid: SELLER_ID, email: 'seller@souqalasli.com', isAnonymous: false },
    'other-seller-token': { uid: OTHER_SELLER_ID, email: 'other@souqalasli.com', isAnonymous: false }
  };

  const app = createApp({
    getAdminClient: () => mockAdmin,
    verifyIdToken: async (token) => {
      if (!tokenMap[token]) throw new Error('Invalid token');
      return tokenMap[token];
    },
    resolveAdmin: async () => ({ isAdmin: false, role: null }),
    env: { ORDER_TOKEN_SECRET: 'integration-test-order-proof-secret-key' },
    logger: { info() {}, warn() {}, error() {} }
  });

  const { baseUrl, close } = await startTestServer(app);
  try {
    // 1. Buyer A places order (zero upfront payment, Option 2 awaiting_capture)
    const orderRes = await fetch(`${baseUrl}/api/orders/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer buyer-a-token'
      },
      body: JSON.stringify({
        listingId: LISTING_ID,
        buyerName: 'طارق نبيل',
        buyerPhone: '01012345678',
        governorate: 'القاهرة',
        addressNotes: 'الحرفيين',
        quantity: 1
      })
    });
    assert.equal(orderRes.status, 201);
    const { order } = await orderRes.json();
    assert.equal(order.visualStatus, 'awaiting_capture');
    assert.equal(order.listingPosition, 'أمامي يمين');

    // 2. Different seller cannot mint capture link for another seller's order
    const forbiddenLinkRes = await fetch(`${baseUrl}/api/seller/orders/${order.id}/capture-link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer other-seller-token'
      },
      body: JSON.stringify({})
    });
    assert.equal(forbiddenLinkRes.status, 403);

    // 3. Owning seller creates capture link + buyer proof link
    const linkRes = await fetch(`${baseUrl}/api/seller/orders/${order.id}/capture-link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer seller-token'
      },
      body: JSON.stringify({})
    });
    assert.equal(linkRes.status, 200);
    const linkData = await linkRes.json();
    const workerToken = new URL(linkData.workerCaptureUrl).searchParams.get('token');
    const buyerToken = new URL(linkData.buyerProofUrl).searchParams.get('token');
    assert.ok(workerToken && buyerToken);
    assert.ok(linkData.workerWhatsAppUrl.startsWith('https://wa.me/?text='));
    assert.ok(linkData.buyerWhatsAppUrl.startsWith('https://wa.me/201012345678?text='));

    // 4. Worker fetches PII-redacted order without logging in
    const workerGetRes = await fetch(`${baseUrl}/api/order-capture?token=${encodeURIComponent(workerToken)}`);
    assert.equal(workerGetRes.status, 200);
    const workerGetData = await workerGetRes.json();
    assert.equal(workerGetData.order.partName, 'باب أمامي يمين استيراد');
    assert.equal(workerGetData.order.listingPosition, 'أمامي يمين');
    assert.equal(workerGetData.order.buyerName, undefined);
    assert.equal(workerGetData.order.buyerContact, undefined);
    assert.equal(workerGetData.order.governorate, undefined);
    assert.equal(workerGetData.order.addressNotes, undefined);
    assert.equal(workerGetData.order.listingPrice, undefined);

    // 5. Buyer proof token cannot access worker capture endpoint
    const wrongWorkerRes = await fetch(`${baseUrl}/api/order-capture?token=${encodeURIComponent(buyerToken)}`);
    assert.equal(wrongWorkerRes.status, 401);

    // 6. Worker submits real inspection photos + workerName
    const photoUrl1 = proofPhotoUrl(order.id, 'door-front.jpg');
    const submitRes = await fetch(`${baseUrl}/api/order-capture/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: workerToken,
        photos: [photoUrl1, TINY_JPEG_DATA_URL],
        workerName: 'كريم المخزن'
      })
    });
    assert.equal(submitRes.status, 200);
    const submitData = await submitRes.json();
    assert.equal(submitData.order.visualStatus, 'pending_buyer_approval');
    assert.equal(submitData.order.inspectionPhotos.length, 2);

    // 7. Seller ROI stats merges visualMetaByOrderId immediately (even if listing photo_urls stays clean!)
    const roiRes = await fetch(`${baseUrl}/api/seller/roi-stats`, {
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(roiRes.status, 200);
    const roiData = await roiRes.json();
    assert.equal(roiData.visualMetaByOrderId[order.id].visualStatus, 'pending_buyer_approval');
    assert.equal(mockAdmin.db.listings[0].photo_urls.length, 0, 'Inspection photos must not auto-pollute listing photos');

    // 8. Buyer B cannot access Buyer A order proof via authenticated orderId
    const buyerBRes = await fetch(`${baseUrl}/api/order-proof?orderId=${order.id}`, {
      headers: { Authorization: 'Bearer buyer-b-token' }
    });
    assert.equal(buyerBRes.status, 403);

    // 9. Buyer A views proof via token and requests reshoot first
    const proofGetRes = await fetch(`${baseUrl}/api/order-proof?token=${encodeURIComponent(buyerToken)}`);
    assert.equal(proofGetRes.status, 200);
    const proofGetData = await proofGetRes.json();
    assert.equal(proofGetData.order.inspectionPhotos.length, 2);

    const reshootRes = await fetch(`${baseUrl}/api/order-proof/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: buyerToken, decision: 'reshoot' })
    });
    assert.equal(reshootRes.status, 200);
    const reshootData = await reshootRes.json();
    assert.equal(reshootData.order.visualStatus, 'reshoot_requested');

    // 10. Buyer A approves via authenticated session on buyer_account -> advances shippingStatus to ready_for_pickup
    const approveRes = await fetch(`${baseUrl}/api/order-proof/decision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer buyer-a-token'
      },
      body: JSON.stringify({ orderId: order.id, decision: 'approve' })
    });
    assert.equal(approveRes.status, 200);
    const approveData = await approveRes.json();
    assert.equal(approveData.order.visualStatus, 'buyer_approved');
    assert.equal(approveData.order.shippingStatus, 'ready_for_pickup');

    // 11. Seller promotes inspection photos with default scope ('similar') -> updates matching seller listings only
    const promoteRes = await fetch(`${baseUrl}/api/seller/orders/${order.id}/promote-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer seller-token'
      },
      body: JSON.stringify({ photoUrls: [photoUrl1] })
    });
    assert.equal(promoteRes.status, 200);
    const promoteData = await promoteRes.json();
    assert.equal(promoteData.scope, 'similar');
    assert.equal(promoteData.added, true);
    assert.equal(promoteData.updatedListingsCount, 2);
    assert.deepEqual(promoteData.photoUrls, [photoUrl1]);

    const similarListing = mockAdmin.db.listings.find(l => l.id === SIMILAR_LISTING_ID);
    const differentListing = mockAdmin.db.listings.find(l => l.id === DIFFERENT_LISTING_ID);
    const otherSellerListing = mockAdmin.db.listings.find(l => l.id === OTHER_SELLER_LISTING_ID);
    assert.deepEqual(similarListing.photo_urls, [photoUrl1], 'Similar listing owned by same seller must receive the photo');
    assert.deepEqual(differentListing.photo_urls, [], 'Opposite position listing must not receive the photo');
    assert.deepEqual(otherSellerListing.photo_urls, [], 'Other seller listing must never be modified');

    // 12. Seller promotes second photo with scope='listing' -> updates ONLY the parent listing, not SIMILAR_LISTING_ID
    const promoteListingOnlyRes = await fetch(`${baseUrl}/api/seller/orders/${order.id}/promote-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer seller-token'
      },
      body: JSON.stringify({ photoUrls: [TINY_JPEG_DATA_URL], scope: 'listing' })
    });
    assert.equal(promoteListingOnlyRes.status, 200);
    const promoteListingOnlyData = await promoteListingOnlyRes.json();
    assert.equal(promoteListingOnlyData.scope, 'listing');
    assert.equal(promoteListingOnlyData.updatedListingsCount, 1);
    assert.deepEqual(promoteListingOnlyData.updatedListingIds, [LISTING_ID]);
    assert.deepEqual(mockAdmin.db.listings.find(l => l.id === LISTING_ID).photo_urls, [photoUrl1, TINY_JPEG_DATA_URL]);
    assert.deepEqual(mockAdmin.db.listings.find(l => l.id === SIMILAR_LISTING_ID).photo_urls, [photoUrl1]);
  } finally {
    await close();
  }
});

test('UI contracts: worker capture, buyer proof, seller dashboard, buyer orders, and strict exclusion of buyer note prompt', () => {
  const captureHtml = fs.readFileSync(path.join(ROOT_DIR, 'order_capture', 'code.html'), 'utf8');
  const captureJs = fs.readFileSync(path.join(ROOT_DIR, 'src', 'features', 'orders', 'order-capture.page.js'), 'utf8');
  const proofHtml = fs.readFileSync(path.join(ROOT_DIR, 'order_proof', 'code.html'), 'utf8');
  const proofJs = fs.readFileSync(path.join(ROOT_DIR, 'src', 'features', 'orders', 'order-proof.page.js'), 'utf8');
  const sellerHtml = fs.readFileSync(path.join(ROOT_DIR, 'seller_dashboard', 'code.html'), 'utf8');
  const sellerJs = [
    'index.js',
    'first-steps.js',
    'manual-order-modal.js',
    'orders-tab.js',
    'inventory-table.js',
    'visual-proof-dialog.js'
  ].map(name => fs.readFileSync(path.join(ROOT_DIR, 'src', 'features', 'seller', 'dashboard', name), 'utf8')).join('\n');
  const sellerSource = `${sellerHtml}\n${sellerJs}`;
  const buyerHtml = fs.readFileSync(path.join(ROOT_DIR, 'buyer_account', 'code.html'), 'utf8');
  const productHtml = `${fs.readFileSync(path.join(ROOT_DIR, 'product_info_page', 'code.html'), 'utf8')}\n${fs.readFileSync(path.join(ROOT_DIR, 'src', 'features', 'listings', 'product-info.page.js'), 'utf8')}`;

  assert.ok(captureHtml.includes('/app.css'), 'order_capture must use compiled app.css');
  assert.ok(captureHtml.includes('/src/features/orders/order-capture.page.js'), 'order_capture must load extracted module');
  assert.ok(captureHtml.includes('id="btn-take-photo"'));
  assert.ok(captureHtml.includes('id="btn-record-video"'));
  assert.ok(captureHtml.includes('id="worker-name-input"'));
  assert.equal(/window\.open|window\.alert/.test(`${captureHtml}\n${captureJs}`), false);

  assert.ok(proofHtml.includes('/app.css'), 'order_proof must use compiled app.css');
  assert.ok(proofHtml.includes('/src/features/orders/order-proof.page.js'), 'order_proof must load extracted module');
  assert.ok(proofHtml.includes('data-proof-decision="approve"'));
  assert.ok(proofHtml.includes('data-proof-decision="reshoot"'));
  assert.equal(/import\s+[\s\S]*from\s+['"]\/src\/features\/auth\/auth-api\.js['"]/.test(`${proofHtml}\n${proofJs}`), false, 'order_proof must lazy-load auth-api.js only for logged-in fallback, never at top level');
  assert.ok(proofJs.includes("import('/src/features/auth/auth-api.js')"), 'order_proof should dynamically import auth-api.js when ?orderId= is used without ?token=');
  assert.equal(/window\.open|window\.alert/.test(`${proofHtml}\n${proofJs}`), false);

  assert.ok(sellerHtml.includes('id="seller-visual-links-modal"'));
  assert.ok(sellerHtml.includes('id="seller-visual-take-photo"'));
  assert.ok(sellerHtml.includes('id="seller-visual-record-video"'));
  assert.ok(sellerHtml.includes('id="seller-visual-save-btn"'));
  assert.ok(sellerHtml.includes('id="seller-visual-keep-photos-box"'));
  assert.ok(sellerHtml.includes('id="seller-visual-keep-prompt-banner"'));
  assert.ok(/name="seller-visual-keep-scope"\s+value="similar"\s+checked/.test(sellerHtml), 'Keep-photos default option must be checked and set to similar');
  assert.ok(sellerHtml.includes('id="seller-visual-worker-wa"'));
  assert.ok(sellerHtml.includes('id="seller-visual-worker-open"'));
  assert.ok(sellerHtml.includes('id="seller-visual-buyer-open"'));
  assert.equal(sellerHtml.includes('id="seller-visual-preview-origin-notice"'), false, 'Preview-origin notice was removed per product request');
  assert.equal(sellerHtml.includes('id="seller-demo-pay-btn"'), false, 'Seller must not simulate buyer payment');
  assert.equal(sellerHtml.includes('id="seller-demo-refresh"'), false, 'Seller payment-refresh CTA was removed');
  assert.ok(sellerSource.includes('data-open-visual-links'));
  assert.ok(sellerSource.includes('data-order-action="shipped"'));
  assert.ok(sellerSource.includes('قبول الطلب وتصوير القطعة'));
  assert.ok(sellerSource.includes('صوّر القطعة للمشتري'));
  assert.equal(sellerSource.includes('تصوير للعامل (واتساب)'), false, 'Must not phrase capture CTA as تصوير للعامل (واتساب)');
  assert.ok(buyerHtml.includes('/order_proof?orderId='));
  assert.ok(productHtml.includes('بدون دفع مقدم'));

  // Explicit user exclusion: NO buyer inspection note prompt about scratches/interior condition anywhere
  for (const html of [captureHtml, captureJs, proofHtml, proofJs, sellerHtml, sellerJs, buyerHtml, productHtml]) {
    assert.equal(html.includes('وريني مكان الخدوش'), false, 'Forbidden scratch note prompt must not appear');
    assert.equal(html.includes('الحالة الداخلية'), false, 'Forbidden interior condition prompt must not appear');
  }
});

test('seller can cancel pending or reshoot photo requests without cancelling the underlying order', async () => {
  const orderPendingId = 'aaaaaaaa-aaaa-4aaa-8aaa-111111111112';
  const orderReshootId = 'aaaaaaaa-aaaa-4aaa-8aaa-111111111113';
  const orderApprovedId = 'aaaaaaaa-aaaa-4aaa-8aaa-111111111114';
  const mockAdmin = createMockSupabaseAdmin({
    orders: [
      {
        id: orderPendingId,
        order_number: 'ORD-CANCEL-1',
        listing_id: LISTING_ID,
        seller_id: SELLER_ID,
        buyer_id: BUYER_A_ID,
        part_name: 'باب أمامي',
        quantity: 1,
        status: 'pending',
        visual_status: 'awaiting_capture',
        inspection_photos: [],
        inspection_video_url: ''
      },
      {
        id: orderReshootId,
        order_number: 'ORD-CANCEL-2',
        listing_id: LISTING_ID,
        seller_id: SELLER_ID,
        buyer_id: BUYER_A_ID,
        part_name: 'فانوس خلفي',
        quantity: 1,
        status: 'accepted',
        visual_status: 'reshoot_requested',
        inspection_photos: ['https://example.test/old.jpg'],
        inspection_video_url: ''
      },
      {
        id: orderApprovedId,
        order_number: 'ORD-CANCEL-3',
        listing_id: LISTING_ID,
        seller_id: SELLER_ID,
        buyer_id: BUYER_A_ID,
        part_name: 'كبوت',
        quantity: 1,
        status: 'accepted',
        visual_status: 'buyer_approved',
        inspection_photos: ['https://example.test/a.jpg', 'https://example.test/b.jpg'],
        inspection_video_url: ''
      }
    ]
  });

  const tokenMap = {
    'seller-token': { uid: SELLER_ID, email: 'seller@example.com' },
    'other-seller-token': { uid: OTHER_SELLER_ID, email: 'other@example.com' }
  };

  const app = createApp({
    getAdminClient: () => mockAdmin,
    verifyIdToken: async token => {
      if (!tokenMap[token]) throw new Error('Invalid token');
      return tokenMap[token];
    },
    resolveAdmin: async () => ({ isAdmin: false, role: null }),
    env: { ORDER_TOKEN_SECRET: 'integration-test-order-proof-secret-key' },
    logger: { info() {}, warn() {}, error() {} }
  });

  const { baseUrl, close } = await startTestServer(app);
  try {
    const forbidden = await fetch(`${baseUrl}/api/seller/orders/${orderPendingId}/cancel-visual-request`, {
      method: 'POST',
      headers: { Authorization: 'Bearer other-seller-token' }
    });
    assert.equal(forbidden.status, 403);

    const badId = await fetch(`${baseUrl}/api/seller/orders/not-a-uuid/cancel-visual-request`, {
      method: 'POST',
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(badId.status, 400);

    const cancelPending = await fetch(`${baseUrl}/api/seller/orders/${orderPendingId}/cancel-visual-request`, {
      method: 'POST',
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(cancelPending.status, 200);
    const pendingPayload = await cancelPending.json();
    assert.equal(pendingPayload.order.visualStatus, 'cancelled_by_seller');
    assert.equal(pendingPayload.order.status, 'pending');
    assert.equal(mockAdmin.db.orders.find(o => o.id === orderPendingId).visual_status, 'cancelled_by_seller');

    const cancelAgain = await fetch(`${baseUrl}/api/seller/orders/${orderPendingId}/cancel-visual-request`, {
      method: 'POST',
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(cancelAgain.status, 400);

    const cancelReshoot = await fetch(`${baseUrl}/api/seller/orders/${orderReshootId}/cancel-visual-request`, {
      method: 'POST',
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(cancelReshoot.status, 200);
    assert.equal((await cancelReshoot.json()).order.visualStatus, 'cancelled_by_seller');

    const cancelApproved = await fetch(`${baseUrl}/api/seller/orders/${orderApprovedId}/cancel-visual-request`, {
      method: 'POST',
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(cancelApproved.status, 400);
  } finally {
    await close();
  }
});

test('direct checkout: new and consumable parts skip seller confirmation, allow direct buyer payment, optional offline photos, and seller tracking', async () => {
  const BUYER_ID = '11111111-1111-4111-8111-111111111111';
  const SELLER_ID = '22222222-2222-4222-8222-222222222222';
  const NEW_LISTING_ID = '33333333-3333-4333-8333-333333333331';
  const CONSUMABLE_LISTING_ID = '33333333-3333-4333-8333-333333333332';

  const mock = createMockSupabaseAdmin({
    listings: [
      {
        id: NEW_LISTING_ID,
        seller_id: SELLER_ID,
        part_name: 'فانوس أمامي',
        part_type: 'new',
        condition: 'جديد',
        category: 'الإضاءة',
        make: 'هيونداي',
        model: 'إلنترا',
        year: '2022',
        price: 1500,
        status: 'approved',
        is_available: true,
        track_inventory: false
      },
      {
        id: CONSUMABLE_LISTING_ID,
        seller_id: SELLER_ID,
        part_name: 'فلتر زيت',
        part_type: 'used',
        condition: 'مستعمل - ممتاز',
        category: 'المحرك',
        make: 'تويوتا',
        model: 'كورولا',
        year: '2021',
        price: 350,
        status: 'approved',
        is_available: true,
        track_inventory: false
      }
    ],
    sellerProfiles: [{ id: SELLER_ID, store_name: 'المتجر التجريبي', phone: '01099998888', is_verified: true, is_suspended: false }],
    buyerProfiles: [{ id: BUYER_ID, buyer_name: 'أحمد علي', phone: '01012345678' }]
  });
  mock.db.demo_shipping_rates = [{ governorate: 'cairo', package_size: 'small', amount_piasters: 5000 }];
  mock.db.demo_checkout_orders = [];
  const baseRpc = mock.rpc;
  mock.rpc = async (name, args) => {
    if (name === 'demo_init_direct_checkout') {
      const order = mock.db.orders.find(o => o.id === args.p_order_id);
      if (!order) return { data: null, error: { message: 'Order not found' } };
      order.status = 'accepted';
      order.visual_status = 'buyer_approved';
      order.shipping_status = 'ready_for_pickup';
      mock.db.demo_checkout_orders.push({ order_id: args.p_order_id, package_size: args.p_package_size || 'small' });
      return { data: null, error: null };
    }
    if (name === 'demo_submit_proof') {
      const order = mock.db.orders.find(o => o.id === args.p_order_id);
      const demo = mock.db.demo_checkout_orders.find(d => d.order_id === args.p_order_id);
      if (demo?.paid_at && !args.p_keep_buyer_approved) {
        return { data: null, error: { message: 'لا يمكن تعديل المعاينة أو حجم الطرد بعد الدفع.' } };
      }
      order.inspection_photos = args.p_photos;
      order.inspection_video_url = args.p_video;
      order.worker_name = args.p_worker;
      order.visual_status = args.p_keep_buyer_approved ? 'buyer_approved' : 'pending_buyer_approval';
      return { data: null, error: null };
    }
    if (name === 'demo_pay_order') {
      const order = mock.db.orders.find(o => o.id === args.p_order_id);
      const demo = mock.db.demo_checkout_orders.find(d => d.order_id === args.p_order_id);
      if (!order || !demo || order.visual_status !== 'buyer_approved') {
        return { data: null, error: { message: 'الدفع غير متاح.' } };
      }
      demo.payment_method = args.p_method;
      demo.product_piasters = args.p_expected_product;
      demo.shipping_piasters = args.p_expected_shipping;
      demo.paid_at = '2026-01-01T00:00:00Z';
      return { data: null, error: null };
    }
    if (name === 'demo_link_shipment') {
      const order = mock.db.orders.find(o => o.id === args.p_order_id);
      const demo = mock.db.demo_checkout_orders.find(d => d.order_id === args.p_order_id);
      if (!order || !demo?.paid_at || order.visual_status !== 'buyer_approved') {
        return { data: null, error: { message: 'تأكيد الشحن متاح للتاجر بعد الدفع فقط.' } };
      }
      demo.tracking_number = args.p_tracking_number;
      demo.shipment_started_at = '2026-01-01T01:00:00Z';
      return { data: null, error: null };
    }
    return baseRpc(name, args);
  };

  const tokens = { 'buyer-token': { uid: BUYER_ID }, 'seller-token': { uid: SELLER_ID } };
  const app = createApp({
    env: { PROTOTYPE_CHECKOUT_ENABLED: 'true', ORDER_PROOF_TOKEN_SECRET: 'test-secret' },
    getAdminClient: () => mock,
    verifyIdToken: async t => tokens[t],
    resolveAdmin: async () => ({ isAdmin: false }),
    logger: { info() {}, warn() {}, error() {} }
  });
  const { baseUrl, close } = await startTestServer(app);
  try {
    // 1. New product skips seller confirmation and initializes direct checkout
    const newOrderRes = await fetch(`${baseUrl}/api/orders/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-token' },
      body: JSON.stringify({ listingId: NEW_LISTING_ID, buyerName: 'أحمد', buyerPhone: '01012345678', governorate: 'القاهرة', addressNotes: 'مدينة نصر', quantity: 1 })
    });
    assert.equal(newOrderRes.status, 201);
    const newOrderBody = await newOrderRes.json();
    assert.equal(newOrderBody.order.status, 'accepted');
    assert.equal(newOrderBody.order.visualStatus, 'buyer_approved');
    assert.equal(newOrderBody.order.directCheckout, true);
    assert.match(newOrderBody.proofUrl, /\/order_proof\?orderId=/);

    // 2. Consumable product also skips seller confirmation
    const consOrderRes = await fetch(`${baseUrl}/api/orders/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-token' },
      body: JSON.stringify({ listingId: CONSUMABLE_LISTING_ID, buyerName: 'أحمد', buyerPhone: '01012345678', governorate: 'القاهرة', addressNotes: 'مدينة نصر', quantity: 1, engineCC: '1600' })
    });
    assert.equal(consOrderRes.status, 201);
    const consOrderBody = await consOrderRes.json();
    assert.equal(consOrderBody.order.status, 'accepted');
    assert.equal(consOrderBody.order.visualStatus, 'buyer_approved');
    assert.equal(consOrderBody.order.directCheckout, true);

    // 3. Buyer pays directly without any seller confirmation or photos
    const orderId = newOrderBody.order.id;
    const payRes = await fetch(`${baseUrl}/api/demo-checkout/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-token' },
      body: JSON.stringify({ orderId, method: 'visa', productPiasters: 150000, shippingPiasters: 5000 })
    });
    assert.equal(payRes.status, 200);
    const payBody = await payRes.json();
    assert.ok(payBody.demo.paidAt);

    // 4. Seller can still attach optional photos requested offline after payment without breaking approval
    const linkRes = await fetch(`${baseUrl}/api/seller/orders/${orderId}/capture-link`, {
      method: 'POST',
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(linkRes.status, 200);
    const { workerCaptureUrl } = await linkRes.json();
    const workerToken = new URL(workerCaptureUrl).searchParams.get('token');
    const proofRes = await fetch(`${baseUrl}/api/order-capture/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: workerToken,
        packageSize: 'small',
        photos: [proofPhotoUrl(orderId, 'p1.jpg'), proofPhotoUrl(orderId, 'p2.jpg')],
        videoUrl: '',
        workerName: 'كريم'
      })
    });
    assert.equal(proofRes.status, 200);
    const proofBody = await proofRes.json();
    assert.equal(proofBody.order.visualStatus, 'buyer_approved');

    // 5. Seller adds tracking number once pushed to shipping company
    const shipRes = await fetch(`${baseUrl}/api/seller/orders/${orderId}/demo-shipment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer seller-token' },
      body: JSON.stringify({ trackingNumber: 'TRK-NEW-901' })
    });
    assert.equal(shipRes.status, 200);
    const shipBody = await shipRes.json();
    assert.equal(shipBody.demo.trackingNumber, 'TRK-NEW-901');
  } finally {
    await close();
  }
});

test('resolveSiteOrigin: prioritizes public/shared origins and allows non-dev public request origin over ais-dev APP_URL', () => {
  const makeReq = ({ origin, host = 'localhost:3000', protocol = 'https' } = {}) => ({
    headers: {
      ...(origin ? { origin } : {}),
      host
    },
    protocol,
    get(name) {
      return this.headers[String(name || '').toLowerCase()] || '';
    }
  });

  // Explicit PUBLIC_APP_URL or SHARED_APP_URL always wins
  assert.equal(
    resolveSiteOrigin(makeReq({ origin: 'https://evil.example.com' }), {
      PUBLIC_APP_URL: 'https://souqalasli.com/',
      APP_URL: 'https://ais-dev-abc.europe-west3.run.app'
    }),
    'https://souqalasli.com'
  );
  assert.equal(
    resolveSiteOrigin(makeReq(), {
      SHARED_APP_URL: 'https://ais-pre-abc.europe-west3.run.app/',
      APP_URL: 'https://ais-dev-abc.europe-west3.run.app'
    }),
    'https://ais-pre-abc.europe-west3.run.app'
  );

  // Non-dev custom APP_URL still beats an arbitrary origin
  assert.equal(
    resolveSiteOrigin(makeReq({ origin: 'https://evil.example.com' }), {
      APP_URL: 'https://market.souqalasli.com/'
    }),
    'https://market.souqalasli.com'
  );

  // When APP_URL is private ais-dev-*.run.app, an allowed non-dev origin (e.g., ais-pre-*) takes priority
  assert.equal(
    resolveSiteOrigin(makeReq({ origin: 'https://ais-pre-yci25.europe-west3.run.app', host: 'ais-pre-yci25.europe-west3.run.app' }), {
      APP_URL: 'https://ais-dev-yci25.europe-west3.run.app',
      ALLOWED_ORIGINS: 'https://ais-pre-yci25.europe-west3.run.app'
    }),
    'https://ais-pre-yci25.europe-west3.run.app'
  );

  // Spoofed disallowed origin is rejected even when APP_URL is ais-dev-*
  assert.equal(
    resolveSiteOrigin(makeReq({ origin: 'https://attacker.example.com' }), {
      APP_URL: 'https://ais-dev-yci25.europe-west3.run.app'
    }),
    'https://ais-dev-yci25.europe-west3.run.app'
  );
});

test('demo_submit_proof RPC always sends explicit p_keep_buyer_approved to avoid PostgreSQL overload ambiguity and falls back safely on PGRST202', async () => {
  const orderId = 'bbbbbbbb-bbbb-4bbb-8bbb-111111111111';
  const env = { NODE_ENV: 'production', PROTOTYPE_CHECKOUT_ENABLED: 'true', ORDER_TOKEN_SECRET: 'unit-test-overload-secret-32chars' };
  const rpcCalls = [];
  let simulateUnmigrated6ArgDb = false;

  const mock = createMockSupabaseAdmin({
    listings: [{
      id: LISTING_ID,
      seller_id: SELLER_ID,
      part_name: 'فانوس أمامي',
      part_type: 'used',
      condition: 'مستعمل',
      price: 900,
      status: 'approved',
      is_available: true
    }],
    orders: [{
      id: orderId,
      listing_id: LISTING_ID,
      seller_id: SELLER_ID,
      buyer_id: BUYER_A_ID,
      status: 'pending',
      visual_status: 'awaiting_capture',
      shipping_status: 'pending_confirmation',
      governorate: 'القاهرة',
      listing_price: 900,
      quantity: 1,
      inspection_photos: [],
      inspection_video_url: ''
    }]
  });
  mock.db.demo_checkout_orders = [];
  mock.rpc = async (name, args) => {
    rpcCalls.push({ name, args: { ...args } });
    if (name === 'demo_submit_proof') {
      if (simulateUnmigrated6ArgDb && Object.prototype.hasOwnProperty.call(args, 'p_keep_buyer_approved')) {
        return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.demo_submit_proof(..., p_keep_buyer_approved)' } };
      }
      const order = mock.db.orders[0];
      order.visual_status = args.p_keep_buyer_approved ? 'buyer_approved' : 'pending_buyer_approval';
      order.inspection_photos = args.p_photos;
      order.inspection_video_url = args.p_video;
      return { data: null, error: null };
    }
    return { data: null, error: null };
  };

  const app = createApp({
    env,
    getAdminClient: () => mock,
    verifyIdToken: async token => ({ uid: token }),
    resolveAdmin: async () => ({ isAdmin: false, role: null }),
    logger: { error() {}, warn() {}, info() {} }
  });
  const { baseUrl, close } = await startTestServer(app);
  const sellerQuote = signOrderCapabilityToken({ orderId, sellerId: SELLER_ID, purpose: PROOF_TOKEN_PURPOSES.SELLER_QUOTE, env });

  try {
    // 1. Used part requires buyer approval: MUST still pass explicit p_keep_buyer_approved: false (7 args)
    const res1 = await fetch(`${baseUrl}/api/order-capture/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: sellerQuote,
        packageSize: 'medium',
        photos: [proofPhotoUrl(orderId, 'p1.jpg'), proofPhotoUrl(orderId, 'p2.jpg')],
        workerName: 'التاجر'
      })
    });
    assert.equal(res1.status, 200);
    assert.equal(rpcCalls.length, 1);
    assert.equal(Object.prototype.hasOwnProperty.call(rpcCalls[0].args, 'p_keep_buyer_approved'), true);
    assert.strictEqual(rpcCalls[0].args.p_keep_buyer_approved, false);

    // 2. Unmigrated 6-arg DB returning PGRST202 falls back cleanly by omitting p_keep_buyer_approved
    simulateUnmigrated6ArgDb = true;
    const res2 = await fetch(`${baseUrl}/api/order-capture/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: sellerQuote,
        packageSize: 'medium',
        photos: [proofPhotoUrl(orderId, 'p1.jpg'), proofPhotoUrl(orderId, 'p2.jpg')],
        workerName: 'التاجر'
      })
    });
    assert.equal(res2.status, 200);
    assert.equal(rpcCalls.length, 3);
    assert.strictEqual(rpcCalls[1].args.p_keep_buyer_approved, false);
    assert.equal(Object.prototype.hasOwnProperty.call(rpcCalls[2].args, 'p_keep_buyer_approved'), false);

    // 3. Migration 033 drops legacy 5-arg and 6-arg overloads of public.demo_submit_proof
    const migrationSql = fs.readFileSync(
      path.join(ROOT_DIR, 'supabase', 'migrations', '033_drop_legacy_demo_submit_proof_overloads.sql'),
      'utf8'
    );
    assert.match(migrationSql, /DROP FUNCTION IF EXISTS public\.demo_submit_proof\(UUID,\s*TEXT,\s*JSONB,\s*TEXT,\s*TEXT\);/i);
    assert.match(migrationSql, /DROP FUNCTION IF EXISTS public\.demo_submit_proof\(UUID,\s*TEXT,\s*JSONB,\s*TEXT,\s*TEXT,\s*NUMERIC\);/i);
  } finally {
    await close();
  }
});

