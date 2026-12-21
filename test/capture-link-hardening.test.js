import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { createApp } from '../server.js';
import {
  evaluateCaptureSubmissionGuard,
  isAllowedInspectionSubmissionMediaUrl
} from '../src/features/orders/order-visual-proof.js';
import {
  DEFAULT_PROOF_TOKEN_TTL_MS,
  PROOF_TOKEN_PURPOSES,
  signOrderCapabilityToken,
  verifyOrderCapabilityToken
} from '../src/features/orders/server/order-proof-tokens.js';

const SELLER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_SELLER_ID = '33333333-3333-4333-8333-333333333333';
const BUYER_ID = '44444444-4444-4444-8444-444444444444';
const ORDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-111111111111';
const PENDING_ORDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-111111111112';
const DELIVERED_ORDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-111111111113';
const ENV = { ORDER_TOKEN_SECRET: 'capture-hardening-test-secret-32chars' };

const proofPhotoUrl = (orderId, name) =>
  `https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/order-inspection-media/order-proofs/${orderId}/${name}`;
const APPROVED_PHOTOS = [proofPhotoUrl(ORDER_ID, 'a.jpg'), proofPhotoUrl(ORDER_ID, 'b.jpg')];

function createMockAdmin(orders) {
  const db = {
    orders: orders.map(o => ({ ...o })),
    listings: [],
    seller_profiles: [],
    buyer_profiles: [],
    seller_leads: [],
    admin_audit_logs: [],
    demo_checkout_orders: []
  };
  function makeQuery(tableName) {
    const state = { filters: [], mode: 'select', insertData: null, updateData: null, singleMode: null, limitVal: null, orderBy: null };
    const builder = {
      select() { return builder; },
      insert(payload) { state.mode = 'insert'; state.insertData = Array.isArray(payload) ? payload : [payload]; return builder; },
      upsert(payload) { state.mode = 'upsert'; state.insertData = [payload]; return builder; },
      update(payload) { state.mode = 'update'; state.updateData = payload; return builder; },
      eq(col, val) { state.filters.push(row => String(row?.[col] ?? '') === String(val ?? '')); return builder; },
      is(col, val) { state.filters.push(row => (val === null ? row?.[col] == null : row?.[col] === val)); return builder; },
      in(col, vals) { const set = new Set((vals || []).map(String)); state.filters.push(row => set.has(String(row?.[col] ?? ''))); return builder; },
      order(col, { ascending = true } = {}) { state.orderBy = { col, ascending }; return builder; },
      limit(n) { state.limitVal = n; return builder; },
      maybeSingle() { state.singleMode = 'maybeSingle'; return execute(); },
      single() { state.singleMode = 'single'; return execute(); },
      then(resolve, reject) { return execute().then(resolve, reject); }
    };
    async function execute() {
      const table = db[tableName] || (db[tableName] = []);
      if (state.mode === 'insert' || state.mode === 'upsert') {
        const inserted = state.insertData.map(item => ({ id: item.id || crypto.randomUUID(), created_at: new Date().toISOString(), ...item }));
        table.push(...inserted);
        return state.singleMode ? { data: inserted[0] || null, error: null } : { data: inserted, error: null };
      }
      let rows = table.filter(row => state.filters.every(fn => fn(row)));
      if (state.mode === 'update') {
        const updated = rows.map(row => { Object.assign(row, state.updateData); return { ...row }; });
        return state.singleMode
          ? { data: updated[0] || null, error: updated[0] ? null : { code: 'PGRST116', message: 'Not found' } }
          : { data: updated, error: null };
      }
      if (state.orderBy) {
        const { col, ascending } = state.orderBy;
        rows = [...rows].sort((a, b) => ascending
          ? String(a?.[col] || '').localeCompare(String(b?.[col] || ''))
          : String(b?.[col] || '').localeCompare(String(a?.[col] || '')));
      }
      if (Number.isFinite(state.limitVal)) rows = rows.slice(0, state.limitVal);
      if (state.singleMode === 'single') {
        return { data: rows[0] || null, error: rows[0] ? null : { code: 'PGRST116', message: 'Not found' } };
      }
      if (state.singleMode === 'maybeSingle') return { data: rows[0] || null, error: null };
      return { data: rows.map(r => ({ ...r })), error: null };
    }
    return builder;
  }
  return {
    db,
    from: makeQuery,
    storage: {
      from(bucket) {
        return {
          async createSignedUploadUrl(objectKey) {
            return { data: { signedUrl: `https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/upload/sign/${bucket}/${objectKey}?token=signed` }, error: null };
          },
          getPublicUrl(objectKey) {
            return { data: { publicUrl: `https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/${bucket}/${objectKey}` } };
          }
        };
      }
    }
  };
}

async function startServer(app) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => server.close(resolve))
  };
}

function baseOrder(overrides = {}) {
  return {
    id: ORDER_ID,
    seller_id: SELLER_ID,
    buyer_id: BUYER_ID,
    part_name: 'باب أمامي',
    quantity: 1,
    status: 'accepted',
    visual_status: 'buyer_approved',
    shipping_status: 'ready_for_pickup',
    listing_price: 1000,
    inspection_photos: [...APPROVED_PHOTOS],
    inspection_video_url: '',
    governorate: 'القاهرة',
    ...overrides
  };
}

test('tokens: 48h TTL, max-age enforcement for legacy 7-day links, revocation version claim', () => {
  assert.equal(DEFAULT_PROOF_TOKEN_TTL_MS, 48 * 60 * 60 * 1000);
  const token = signOrderCapabilityToken({
    orderId: ORDER_ID, sellerId: SELLER_ID, purpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE,
    tokenVersion: 3, ttlMs: 7 * 24 * 60 * 60 * 1000, env: ENV
  });
  const verified = verifyOrderCapabilityToken(token, { expectedPurpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, env: ENV });
  assert.equal(verified.valid, true);
  assert.equal(verified.payload.tokenVersion, 3);
  assert.ok(verified.payload.exp - verified.payload.iat <= DEFAULT_PROOF_TOKEN_TTL_MS, 'TTL is clamped to 48h');

  // A legacy token minted with a 7-day expiry 3 days ago must already be dead.
  const now = Date.now();
  const payloadB64 = Buffer.from(JSON.stringify({
    v: 1, purpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, orderId: ORDER_ID, sellerId: SELLER_ID,
    iat: now - 3 * 24 * 60 * 60 * 1000, exp: now + 4 * 24 * 60 * 60 * 1000
  }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', ENV.ORDER_TOKEN_SECRET).update(payloadB64).digest('base64url');
  const legacy = verifyOrderCapabilityToken(`${payloadB64}.${sig}`, {
    expectedPurpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, env: ENV
  });
  assert.equal(legacy.valid, false);
  assert.equal(legacy.reason, 'expired_token');
});

test('guard: price/media/package state rules', () => {
  const approved = {
    status: 'accepted', visualStatus: 'buyer_approved', shippingStatus: 'ready_for_pickup',
    listingPrice: 1000, inspectionPhotos: APPROVED_PHOTOS, inspectionVideoUrl: '', packageSize: 'small'
  };
  // Worker token can never reprice.
  assert.equal(evaluateCaptureSubmissionGuard({
    order: approved, isSellerQuote: false, hasSubmittedPrice: true, submittedPrice: 1, photos: APPROVED_PHOTOS
  }).httpStatus, 403);
  // Seller quote cannot reprice an approved priced order.
  assert.equal(evaluateCaptureSubmissionGuard({
    order: approved, isSellerQuote: true, hasSubmittedPrice: true, submittedPrice: 900, photos: APPROVED_PHOTOS
  }).code, 'price_after_approval');
  // Approved media cannot be swapped; identical resubmit (package-only) can.
  assert.equal(evaluateCaptureSubmissionGuard({
    order: approved, photos: [proofPhotoUrl(ORDER_ID, 'evil.jpg'), APPROVED_PHOTOS[1]]
  }).code, 'media_after_approval');
  assert.equal(evaluateCaptureSubmissionGuard({
    order: approved, photos: APPROVED_PHOTOS, requestedPackageSize: 'large'
  }).allowed, true);
  // First attach on pre-approved direct-checkout order (no media yet) is allowed, even paid.
  assert.equal(evaluateCaptureSubmissionGuard({
    order: { ...approved, inspectionPhotos: [] }, photos: APPROVED_PHOTOS, paidAt: new Date().toISOString()
  }).allowed, true);
  // Paid + existing media swap, shipped, delivered, cancelled all blocked.
  assert.equal(evaluateCaptureSubmissionGuard({
    order: { ...approved, visualStatus: 'pending_buyer_approval' },
    photos: [proofPhotoUrl(ORDER_ID, 'x.jpg'), APPROVED_PHOTOS[1]], paidAt: new Date().toISOString()
  }).code, 'media_after_payment');
  assert.equal(evaluateCaptureSubmissionGuard({
    order: { ...approved, shippingStatus: 'in_transit' }, photos: APPROVED_PHOTOS
  }).code, 'order_shipped');
  assert.equal(evaluateCaptureSubmissionGuard({
    order: { ...approved, status: 'delivered', shippingStatus: 'delivered' }, photos: APPROVED_PHOTOS
  }).code, 'order_terminal');
  assert.equal(evaluateCaptureSubmissionGuard({
    order: { ...approved, status: 'cancelled' }, photos: APPROVED_PHOTOS
  }).allowed, false);
  // Unpriced seller quote may set the first price; pending media may be replaced.
  assert.equal(evaluateCaptureSubmissionGuard({
    order: { ...approved, visualStatus: 'awaiting_capture', listingPrice: 0, inspectionPhotos: [] },
    isSellerQuote: true, hasSubmittedPrice: true, submittedPrice: 2450, photos: APPROVED_PHOTOS
  }).allowed, true);
  assert.equal(evaluateCaptureSubmissionGuard({
    order: { ...approved, visualStatus: 'reshoot_requested' },
    photos: [proofPhotoUrl(ORDER_ID, 'new.jpg'), APPROVED_PHOTOS[1]]
  }).allowed, true);
  // Package size cannot change after payment.
  assert.equal(evaluateCaptureSubmissionGuard({
    order: approved, photos: APPROVED_PHOTOS, requestedPackageSize: 'large', paidAt: new Date().toISOString()
  }).code, 'package_after_payment');
});

test('media policy: only app upload storage bound to the order is accepted', () => {
  const policy = {
    allowedUrlPrefixes: [`https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/order-inspection-media/order-proofs/${ORDER_ID}/`],
    cloudinary: { cloudName: 'souq-test', folder: 'souq-alasli/listings' }
  };
  assert.equal(isAllowedInspectionSubmissionMediaUrl(proofPhotoUrl(ORDER_ID, 'a.jpg'), policy), true);
  assert.equal(isAllowedInspectionSubmissionMediaUrl(proofPhotoUrl(PENDING_ORDER_ID, 'a.jpg'), policy), false, 'another order\'s key');
  assert.equal(isAllowedInspectionSubmissionMediaUrl('https://evil.example.com/a.jpg', policy), false);
  assert.equal(isAllowedInspectionSubmissionMediaUrl('https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/listing-photos/a.jpg', policy), false, 'wrong bucket');
  assert.equal(isAllowedInspectionSubmissionMediaUrl('https://res.cloudinary.com/souq-test/image/upload/v1/souq-alasli/listings/a.jpg', policy), true);
  assert.equal(isAllowedInspectionSubmissionMediaUrl('https://res.cloudinary.com/souq-test/image/upload/v1/other/a.jpg', policy), false);
});

test('API: leaked capture link cannot reprice, swap approved photos, or survive revocation', async () => {
  const mock = createMockAdmin([
    baseOrder(),
    baseOrder({
      id: PENDING_ORDER_ID, status: 'pending', visual_status: 'awaiting_capture',
      shipping_status: 'pending_confirmation', listing_price: 0, inspection_photos: []
    }),
    baseOrder({
      id: DELIVERED_ORDER_ID, status: 'delivered', shipping_status: 'delivered',
      delivered_at: new Date().toISOString()
    })
  ]);
  const app = createApp({
    env: ENV,
    getAdminClient: () => mock,
    verifyIdToken: async token => ({ uid: token }),
    resolveAdmin: async () => ({ isAdmin: false, role: null }),
    logger: { info() {}, warn() {}, error() {} }
  });
  const { baseUrl, close } = await startServer(app);
  const post = (url, body, bearer) => fetch(`${baseUrl}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body)
  });
  const worker = signOrderCapabilityToken({ orderId: ORDER_ID, sellerId: SELLER_ID, purpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, env: ENV });
  const quote = signOrderCapabilityToken({ orderId: ORDER_ID, sellerId: SELLER_ID, purpose: PROOF_TOKEN_PURPOSES.SELLER_QUOTE, env: ENV });
  const wrongSeller = signOrderCapabilityToken({ orderId: ORDER_ID, sellerId: OTHER_SELLER_ID, purpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, env: ENV });
  try {
    // Token sellerId must match the order's seller.
    assert.equal((await fetch(`${baseUrl}/api/order-capture?token=${wrongSeller}`)).status, 401);
    assert.equal((await post('/api/order-capture/submit', { token: wrongSeller, photos: APPROVED_PHOTOS })).status, 401);

    // Worker link cannot reprice; seller-quote link cannot reprice after approval.
    assert.equal((await post('/api/order-capture/submit', {
      token: worker, photos: APPROVED_PHOTOS, orderPrice: 1
    })).status, 403);
    assert.equal((await post('/api/order-capture/submit', {
      token: quote, photos: APPROVED_PHOTOS, orderPrice: 900, packageSize: 'small'
    })).status, 409);
    assert.equal(mock.db.orders[0].listing_price, 1000);

    // Approved photos cannot be swapped; identical resubmit still works.
    assert.equal((await post('/api/order-capture/submit', {
      token: worker, photos: [proofPhotoUrl(ORDER_ID, 'swapped.jpg'), APPROVED_PHOTOS[1]]
    })).status, 409);
    assert.deepEqual(mock.db.orders[0].inspection_photos, APPROVED_PHOTOS);
    assert.equal((await post('/api/order-capture/submit', {
      token: worker, photos: APPROVED_PHOTOS, packageSize: 'large'
    })).status, 200);
    assert.equal(mock.db.orders[0].visual_status, 'buyer_approved', 'identical resubmit preserves approval');

    // Presign is refused once approved media exists, allowed while awaiting capture.
    assert.equal((await post('/api/order-capture/presign', {
      token: worker, contentType: 'image/jpeg', sizeBytes: 1000
    })).status, 409);
    const pendingWorker = signOrderCapabilityToken({
      orderId: PENDING_ORDER_ID, sellerId: SELLER_ID, purpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, env: ENV
    });
    const presignRes = await post('/api/order-capture/presign', {
      token: pendingWorker, contentType: 'image/jpeg', sizeBytes: 1000
    });
    assert.equal(presignRes.status, 200);
    const presign = await presignRes.json();
    assert.ok(presign.publicUrl.includes(`/order-proofs/${PENDING_ORDER_ID}/`));

    // Arbitrary media hosts are rejected on submit.
    const pendingQuote = signOrderCapabilityToken({
      orderId: PENDING_ORDER_ID, sellerId: SELLER_ID, purpose: PROOF_TOKEN_PURPOSES.SELLER_QUOTE, env: ENV
    });
    assert.equal((await post('/api/order-capture/submit', {
      token: pendingQuote, orderPrice: 500, packageSize: 'small',
      photos: ['https://evil.example.com/a.jpg', 'https://evil.example.com/b.jpg']
    })).status, 400);
    assert.equal((await post('/api/order-capture/submit', {
      token: pendingQuote, orderPrice: 500, packageSize: 'small',
      photos: [proofPhotoUrl(PENDING_ORDER_ID, 'a.jpg'), proofPhotoUrl(PENDING_ORDER_ID, 'b.jpg')]
    })).status, 200);

    // Delivered orders reject capture submissions.
    const deliveredWorker = signOrderCapabilityToken({
      orderId: DELIVERED_ORDER_ID, sellerId: SELLER_ID, purpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, env: ENV
    });
    assert.equal((await post('/api/order-capture/submit', {
      token: deliveredWorker, photos: [proofPhotoUrl(DELIVERED_ORDER_ID, 'a.jpg'), proofPhotoUrl(DELIVERED_ORDER_ID, 'b.jpg')]
    })).status, 409);

    // Revocation: rotating kills old worker/quote/buyer links, new links work.
    const buyer = signOrderCapabilityToken({ orderId: ORDER_ID, sellerId: SELLER_ID, purpose: PROOF_TOKEN_PURPOSES.BUYER_PROOF, env: ENV });
    assert.equal((await fetch(`${baseUrl}/api/order-proof?token=${buyer}`)).status, 200);
    const rotateRes = await post(`/api/seller/orders/${ORDER_ID}/capture-link`, { rotateCaptureToken: true }, SELLER_ID);
    assert.equal(rotateRes.status, 200);
    const rotated = await rotateRes.json();
    assert.equal(rotated.linksRevoked, true);
    assert.equal(rotated.captureTokenVersion, 1);
    assert.equal(mock.db.orders[0].capture_token_version, 1);
    assert.equal((await fetch(`${baseUrl}/api/order-capture?token=${worker}`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/order-capture?token=${quote}`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/order-proof?token=${buyer}`)).status, 401);
    const newWorker = new URL(rotated.workerCaptureUrl).searchParams.get('token');
    assert.equal((await fetch(`${baseUrl}/api/order-capture?token=${newWorker}`)).status, 200);
    // A plain capture-link call (dashboard reopen) must not rotate again.
    const reopenRes = await post(`/api/seller/orders/${ORDER_ID}/capture-link`, {}, SELLER_ID);
    assert.equal((await reopenRes.json()).captureTokenVersion, 1);
    assert.equal((await fetch(`${baseUrl}/api/order-capture?token=${newWorker}`)).status, 200);
  } finally {
    await close();
  }
});
