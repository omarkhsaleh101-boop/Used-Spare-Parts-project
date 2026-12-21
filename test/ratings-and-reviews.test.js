import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { createApp } from '../server.js';
import { SUPER_ADMIN_EMAIL } from '../src/shared/server/supabase-server.js';
import {
  MAX_REVIEW_TEXT_LENGTH,
  computeRatingSummary,
  filterPublicSellerReviews,
  isOrderEligibleForRating,
  validateCustomerReviewText,
  validateRatingScore,
  validateSellerToBuyerRatingPayload
} from '../src/features/orders/ratings.js';

// ---------------------------------------------------------------------------
// Unit tests for shared rating & review validation / aggregation rules
// ---------------------------------------------------------------------------

test('isOrderEligibleForRating allows only delivered or completed orders', () => {
  assert.equal(isOrderEligibleForRating({ status: 'delivered' }), true);
  assert.equal(isOrderEligibleForRating({ status: 'completed' }), true);
  assert.equal(isOrderEligibleForRating('DELIVERED'), true);
  assert.equal(isOrderEligibleForRating({ status: 'pending' }), false);
  assert.equal(isOrderEligibleForRating({ status: 'accepted' }), false);
  assert.equal(isOrderEligibleForRating({ status: 'cancelled' }), false);
  assert.equal(isOrderEligibleForRating({ status: 'declined' }), false);
  assert.equal(isOrderEligibleForRating(null), false);
});

test('validateRatingScore enforces integer 1..5', () => {
  for (const valid of [1, 2, 3, 4, 5, '4']) {
    const res = validateRatingScore(valid);
    assert.equal(res.valid, true);
    assert.equal(res.value, Number(valid));
  }
  for (const invalid of [0, 6, -1, 4.5, '', null, undefined, 'abc']) {
    const res = validateRatingScore(invalid);
    assert.equal(res.valid, false);
  }
});

test('validateCustomerReviewText allows empty optional reviews and caps length', () => {
  assert.deepEqual(validateCustomerReviewText('   '), {
    valid: true,
    value: '',
    hasReview: false,
    error: null
  });
  const ok = validateCustomerReviewText('  قطعة أصلية وتوصيل سريع  ');
  assert.equal(ok.valid, true);
  assert.equal(ok.hasReview, true);
  assert.equal(ok.value, 'قطعة أصلية وتوصيل سريع');

  const tooLong = validateCustomerReviewText('a'.repeat(MAX_REVIEW_TEXT_LENGTH + 1));
  assert.equal(tooLong.valid, false);
});

test('validateSellerToBuyerRatingPayload strictly forbids written reviews from sellers', () => {
  const valid = validateSellerToBuyerRatingPayload({ rating: 5 });
  assert.equal(valid.valid, true);
  assert.equal(valid.rating, 5);

  for (const forbidden of [
    { rating: 5, reviewText: 'مشتري ممتاز' },
    { rating: 4, review_text: 'Good customer' },
    { rating: 3, review: 'Okay' },
    { rating: 5, comment: 'Fast pickup' }
  ]) {
    const res = validateSellerToBuyerRatingPayload(forbidden);
    assert.equal(res.valid, false);
  }
});

test('computeRatingSummary counts all star ratings automatically while filterPublicSellerReviews exposes only approved reviews', () => {
  const rows = [
    { id: '1', order_id: 'o1', seller_id: 's1', buyer_name: 'أحمد', rating: 5, review_text: 'ممتاز', review_status: 'pending', created_at: '2026-12-01T10:00:00Z' },
    { id: '2', order_id: 'o2', seller_id: 's1', buyer_name: 'محمود', rating: 4, review_text: 'جيد جداً', review_status: 'approved', created_at: '2026-12-01T11:00:00Z' },
    { id: '3', order_id: 'o3', seller_id: 's1', buyer_name: 'كريم', rating: 3, review_text: 'غير مناسب للنشر', review_status: 'rejected', created_at: '2026-12-01T12:00:00Z' }
  ];

  // Automatic score includes all 3 ratings: (5 + 4 + 3) / 3 = 4.0
  const summary = computeRatingSummary(rows);
  assert.equal(summary.count, 3);
  assert.equal(summary.average, 4);

  // Public reviews include ONLY the Super-Admin-approved review
  const published = filterPublicSellerReviews(rows);
  assert.equal(published.length, 1);
  assert.equal(published[0].id, '2');
  assert.equal(published[0].reviewText, 'جيد جداً');
});

// ---------------------------------------------------------------------------
// Live Express API integration tests (native tables + durable fallback mode)
// ---------------------------------------------------------------------------

function createMockAdminClient({ missingRatingsTables = false, seed = {} } = {}) {
  const db = {
    orders: [...(seed.orders || [])],
    seller_profiles: [...(seed.seller_profiles || [])],
    buyer_profiles: [...(seed.buyer_profiles || [])],
    admins: [...(seed.admins || [])],
    seller_ratings: [...(seed.seller_ratings || [])],
    buyer_ratings: [...(seed.buyer_ratings || [])],
    admin_audit_logs: [...(seed.admin_audit_logs || [])]
  };

  function makeQueryBuilder(table) {
    let op = 'select';
    let insertData = null;
    let updateData = null;
    const filters = [];
    let orderSpec = null;
    let limitCount = null;
    let expectSingle = false;
    let expectMaybeSingle = false;

    const builder = {
      select() {
        return builder;
      },
      insert(payload) {
        op = 'insert';
        insertData = payload;
        return builder;
      },
      update(payload) {
        op = 'update';
        updateData = payload;
        return builder;
      },
      eq(col, val) {
        filters.push(row => String(row?.[col] ?? '') === String(val ?? ''));
        return builder;
      },
      in(col, vals) {
        const set = new Set((vals || []).map(v => String(v)));
        filters.push(row => set.has(String(row?.[col] ?? '')));
        return builder;
      },
      not(col, operator, val) {
        if (operator === 'is' && val === null) {
          filters.push(row => row?.[col] !== null && row?.[col] !== undefined);
        }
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
      single() {
        expectSingle = true;
        return builder;
      },
      maybeSingle() {
        expectMaybeSingle = true;
        return builder;
      },
      then(resolve, reject) {
        try {
          const result = execute();
          resolve(result);
        } catch (err) {
          reject(err);
        }
      }
    };

    function execute() {
      if (missingRatingsTables && (table === 'seller_ratings' || table === 'buyer_ratings')) {
        return {
          data: null,
          error: { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` }
        };
      }
      const rows = db[table] || [];

      if (op === 'insert') {
        const items = Array.isArray(insertData) ? insertData : [insertData];
        const inserted = [];
        for (const item of items) {
          if ((table === 'seller_ratings' || table === 'buyer_ratings') && rows.some(r => r.order_id === item.order_id)) {
            return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
          }
          const now = new Date().toISOString();
          const row = {
            id: item.id || crypto.randomUUID(),
            created_at: item.created_at || now,
            updated_at: item.updated_at || now,
            ...item
          };
          rows.push(row);
          inserted.push({ ...row });
        }
        if (expectSingle || expectMaybeSingle) {
          return { data: inserted[0] || null, error: null };
        }
        return { data: inserted, error: null };
      }

      if (op === 'update') {
        const matched = [];
        for (const row of rows) {
          if (filters.every(fn => fn(row))) {
            Object.assign(row, updateData);
            matched.push({ ...row });
          }
        }
        if (expectSingle) {
          return { data: matched[0] || null, error: matched[0] ? null : { code: 'PGRST116', message: 'Not found' } };
        }
        return { data: matched, error: null };
      }

      let result = rows.filter(row => filters.every(fn => fn(row))).map(r => ({ ...r }));
      if (orderSpec) {
        result.sort((a, b) => {
          const av = String(a?.[orderSpec.col] || '');
          const bv = String(b?.[orderSpec.col] || '');
          return orderSpec.ascending ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (typeof limitCount === 'number') {
        result = result.slice(0, limitCount);
      }
      if (expectSingle || expectMaybeSingle) {
        return { data: result[0] || null, error: null };
      }
      return { data: result, error: null };
    }

    return builder;
  }

  return {
    db,
    from(table) {
      return makeQueryBuilder(table);
    }
  };
}

async function runApiSuite({ missingRatingsTables }) {
  const BUYER_ID = '11111111-1111-4111-8111-111111111111';
  const OTHER_BUYER_ID = '22222222-2222-4222-8222-222222222222';
  const SELLER_ID = '33333333-3333-4333-8333-333333333333';
  const ADMIN_ID = '44444444-4444-4444-8444-444444444444';
  const SUPER_ADMIN_ID = '55555555-5555-4555-8555-555555555555';
  const DELIVERED_ORDER_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  const DELIVERED_ORDER_2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  const PENDING_ORDER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

  const mockAdmin = createMockAdminClient({
    missingRatingsTables,
    seed: {
      seller_profiles: [
        { id: SELLER_ID, store_name: 'مركز النجم للاستيراد', seller_name: 'محمد نجم' }
      ],
      buyer_profiles: [
        { id: BUYER_ID, buyer_name: 'أحمد حسن' }
      ],
      admins: [
        { user_id: ADMIN_ID, email: 'staff@souqalasli.com', role: 'admin' },
        { user_id: SUPER_ADMIN_ID, email: SUPER_ADMIN_EMAIL, role: 'super_admin' }
      ],
      orders: [
        {
          id: DELIVERED_ORDER_1,
          seller_id: SELLER_ID,
          buyer_id: BUYER_ID,
          part_name: 'فانوس أمامي كورولا 2018',
          seller_name: 'مركز النجم للاستيراد',
          buyer_name: 'أحمد حسن',
          status: 'delivered'
        },
        {
          id: DELIVERED_ORDER_2,
          seller_id: SELLER_ID,
          buyer_id: OTHER_BUYER_ID,
          part_name: 'كباس تكييف سيراتو',
          seller_name: 'مركز النجم للاستيراد',
          buyer_name: 'عمر خالد',
          status: 'completed'
        },
        {
          id: PENDING_ORDER,
          seller_id: SELLER_ID,
          buyer_id: BUYER_ID,
          part_name: 'ردياتير نيسان صني',
          seller_name: 'مركز النجم للاستيراد',
          buyer_name: 'أحمد حسن',
          status: 'pending'
        }
      ]
    }
  });

  const TOKENS = {
    buyer: { uid: BUYER_ID, email: '1012345678@buyer-login.souqalasli.com', isAnonymous: false },
    otherBuyer: { uid: OTHER_BUYER_ID, email: '1099999999@buyer-login.souqalasli.com', isAnonymous: false },
    seller: { uid: SELLER_ID, email: '1022222222@phone-login.souqalasli.com', isAnonymous: false },
    admin: { uid: ADMIN_ID, email: 'staff@souqalasli.com', isAnonymous: false },
    superAdmin: { uid: SUPER_ADMIN_ID, email: SUPER_ADMIN_EMAIL, isAnonymous: false }
  };

  const app = createApp({
    env: { NODE_ENV: 'test', APP_URL: 'http://127.0.0.1:3000' },
    verifyIdToken: async (token) => {
      if (!TOKENS[token]) {
        const err = new Error('Invalid token');
        err.status = 401;
        throw err;
      }
      return TOKENS[token];
    },
    getAdminClient: () => mockAdmin
  });

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const reqJson = async (method, urlPath, { token, body } = {}) => {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };

  try {
    // 1. Buyer cannot rate a pending (non-completed) order
    const earlyRate = await reqJson('POST', '/api/ratings/seller', {
      token: 'buyer',
      body: { orderId: PENDING_ORDER, rating: 5, reviewText: 'ممتاز' }
    });
    assert.equal(earlyRate.status, 400);

    // 2. Non-owner buyer cannot rate another buyer's order
    const wrongOwner = await reqJson('POST', '/api/ratings/seller', {
      token: 'otherBuyer',
      body: { orderId: DELIVERED_ORDER_1, rating: 1, reviewText: 'Fake' }
    });
    assert.equal(wrongOwner.status, 403);

    // 3. Buyer submits 5-star rating + written review on completed order
    const buyerSubmit = await reqJson('POST', '/api/ratings/seller', {
      token: 'buyer',
      body: { orderId: DELIVERED_ORDER_1, rating: 5, reviewText: 'قطعة أصلية ممتازة وتغليف احترافي' }
    });
    assert.equal(buyerSubmit.status, 201);
    assert.equal(buyerSubmit.data.rating.rating, 5);
    assert.equal(buyerSubmit.data.rating.reviewStatus, 'pending');
    assert.equal(buyerSubmit.data.summary.average, 5);
    assert.equal(buyerSubmit.data.summary.count, 1);
    const firstRatingId = buyerSubmit.data.rating.id;

    // 4. Public seller profile IMMEDIATELY shows automatic 5.0 score, while pending written review is HIDDEN
    const publicBeforeModeration = await reqJson('GET', `/api/sellers/${SELLER_ID}/reviews`);
    assert.equal(publicBeforeModeration.status, 200);
    assert.equal(publicBeforeModeration.data.summary.average, 5);
    assert.equal(publicBeforeModeration.data.summary.count, 1);
    assert.equal(publicBeforeModeration.data.reviews.length, 0);

    // 5. Duplicate buyer rating on same order is blocked with 409
    const dupBuyer = await reqJson('POST', '/api/ratings/seller', {
      token: 'buyer',
      body: { orderId: DELIVERED_ORDER_1, rating: 4 }
    });
    assert.equal(dupBuyer.status, 409);

    // 6. Regular admin (NOT super_admin) is forbidden from moderation queue & decision
    const staffList = await reqJson('GET', '/api/admin/reviews', { token: 'admin' });
    assert.equal(staffList.status, 403);
    const staffMod = await reqJson('POST', `/api/admin/reviews/${firstRatingId}/moderate`, {
      token: 'admin',
      body: { decision: 'approved' }
    });
    assert.equal(staffMod.status, 403);

    // 7. Super Admin sees pending review and approves it
    const superList = await reqJson('GET', '/api/admin/reviews', { token: 'superAdmin' });
    assert.equal(superList.status, 200);
    assert.equal(superList.data.counts.pending, 1);
    assert.equal(superList.data.reviews[0].id, firstRatingId);

    const approveRes = await reqJson('POST', `/api/admin/reviews/${firstRatingId}/moderate`, {
      token: 'superAdmin',
      body: { decision: 'approved', moderationNote: 'Verified authentic review' }
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.data.review.reviewStatus, 'approved');

    // 8. Public seller profile NOW displays the approved written review
    const publicAfterApprove = await reqJson('GET', `/api/sellers/${SELLER_ID}/reviews`);
    assert.equal(publicAfterApprove.status, 200);
    assert.equal(publicAfterApprove.data.reviews.length, 1);
    assert.equal(publicAfterApprove.data.reviews[0].reviewText, 'قطعة أصلية ممتازة وتغليف احترافي');

    // 9. Second buyer submits 3-star rating + review; Super Admin rejects review text -> automatic avg becomes 4.0 while rejected text stays hidden
    const secondBuyerSubmit = await reqJson('POST', '/api/ratings/seller', {
      token: 'otherBuyer',
      body: { orderId: DELIVERED_ORDER_2, rating: 3, reviewText: 'كلام غير لائق للعرض' }
    });
    assert.equal(secondBuyerSubmit.status, 201);
    assert.equal(secondBuyerSubmit.data.summary.average, 4);
    assert.equal(secondBuyerSubmit.data.summary.count, 2);

    const rejectRes = await reqJson('POST', `/api/admin/reviews/${secondBuyerSubmit.data.rating.id}/moderate`, {
      token: 'superAdmin',
      body: { decision: 'rejected', moderationNote: 'Inappropriate wording' }
    });
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectRes.data.review.reviewStatus, 'rejected');

    const publicAfterReject = await reqJson('GET', `/api/sellers/${SELLER_ID}/reviews`);
    assert.equal(publicAfterReject.data.summary.average, 4);
    assert.equal(publicAfterReject.data.summary.count, 2);
    assert.equal(publicAfterReject.data.reviews.length, 1);

    // 10. Seller attempts to submit a written review for the buyer -> STRICTLY REJECTED (400)
    const sellerWithReview = await reqJson('POST', '/api/ratings/buyer', {
      token: 'seller',
      body: { orderId: DELIVERED_ORDER_1, rating: 5, reviewText: 'مشتري ملتزم' }
    });
    assert.equal(sellerWithReview.status, 400);

    // 11. Seller cannot rate buyer on non-completed order (400)
    const sellerEarly = await reqJson('POST', '/api/ratings/buyer', {
      token: 'seller',
      body: { orderId: PENDING_ORDER, rating: 5 }
    });
    assert.equal(sellerEarly.status, 400);

    // 12. Seller submits star-only rating for buyer on completed order -> succeeds (201)
    const sellerOk = await reqJson('POST', '/api/ratings/buyer', {
      token: 'seller',
      body: { orderId: DELIVERED_ORDER_1, rating: 4 }
    });
    assert.equal(sellerOk.status, 201);
    assert.equal(sellerOk.data.rating.rating, 4);
    assert.equal(sellerOk.data.summary.average, 4);
    assert.equal(sellerOk.data.summary.count, 1);

    // 13. Duplicate seller -> buyer rating is blocked (409)
    const sellerDup = await reqJson('POST', '/api/ratings/buyer', {
      token: 'seller',
      body: { orderId: DELIVERED_ORDER_1, rating: 5 }
    });
    assert.equal(sellerDup.status, 409);

    // 14. GET /api/ratings/my-orders returns accurate state for both buyer and seller
    const myBuyerRatings = await reqJson('GET', '/api/ratings/my-orders', { token: 'buyer' });
    assert.equal(myBuyerRatings.status, 200);
    assert.equal(myBuyerRatings.data.sellerRatingsByOrderId[DELIVERED_ORDER_1].reviewStatus, 'approved');
    assert.equal(myBuyerRatings.data.myBuyerRatingSummary.average, 4);

    const mySellerRatings = await reqJson('GET', '/api/ratings/my-orders', { token: 'seller' });
    assert.equal(mySellerRatings.status, 200);
    assert.equal(mySellerRatings.data.buyerRatingsByOrderId[DELIVERED_ORDER_1].rating, 4);
    assert.equal(mySellerRatings.data.buyerSummariesById[BUYER_ID].average, 4);
    // Seller must NOT see rejected review text in their order ratings map
    assert.equal(mySellerRatings.data.sellerRatingsByOrderId[DELIVERED_ORDER_2].reviewText, '');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('Ratings & review moderation API end-to-end (native seller_ratings/buyer_ratings tables)', async () => {
  await runApiSuite({ missingRatingsTables: false });
});

test('Ratings & review moderation API end-to-end (durable admin_audit_logs fallback when migration 012 is pending)', async () => {
  await runApiSuite({ missingRatingsTables: true });
});
