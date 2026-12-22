import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createApp } from '../server.js';
import { isConsumablePart } from '../src/shared/lib/product-categories.js';
import { formatVehicleDisplay } from '../src/features/listings/vehicle-catalog.js';
import { isOrderEligibleForRating } from '../src/features/orders/ratings.js';
import { buildBuyerOrderReminderWhatsAppUrl } from '../src/features/orders/order-notifications.js';
import { mapOrderRowToClient } from '../supabase-client.js';

const buyerAccountHtml = readFileSync(new URL('../buyer_account/code.html', import.meta.url), 'utf-8');
const productInfoHtml = `${readFileSync(new URL('../product_info_page/code.html', import.meta.url), 'utf-8')}\n${readFileSync(new URL('../src/features/listings/product-info.page.js', import.meta.url), 'utf-8')}`;
const localesEn = JSON.parse(readFileSync(new URL('../locales/en.json', import.meta.url), 'utf-8'));

test('isConsumablePart identifies consumable part titles accurately without false positives', () => {
  for (const title of [
    'طقم تيل فرامل أمامي أصلي',
    'سير كاتينة ياباني',
    'بوجيهات إيريديوم طقم 4',
    'بطارية فارتا 70 أمبير',
    'فلتر زيت أصلي',
    'فلتر هواء موتور',
    'فلتر بنزين تويوتا'
  ]) {
    assert.equal(isConsumablePart(title), true, `Expected consumable: ${title}`);
  }
  assert.equal(isConsumablePart('قعدة بطارية'), false);
  assert.equal(isConsumablePart('عمة هواء'), false);
  assert.equal(isConsumablePart('فانوس أمامي يمين استيراد'), false);
});

test('formatVehicleDisplay avoids duplicate or conflicting generation year ranges', () => {
  assert.equal(
    formatVehicleDisplay({ make: 'toyota', model: 'corolla_e150', year: '2014-2019' }, 'ar'),
    'تويوتا كورولا (2008-2013)'
  );
  assert.equal(
    formatVehicleDisplay({ make: 'toyota', model: 'corolla_e150', year: '2008-2013' }, 'ar'),
    'تويوتا كورولا (2008-2013)'
  );
  assert.equal(
    formatVehicleDisplay({ make: 'toyota', model: 'corolla_e150', year: '2014-2019' }, 'en'),
    'Toyota Corolla (2008-2013)'
  );
  assert.equal(
    formatVehicleDisplay({ make: 'kia', model: 'cerato', year: '2016' }, 'ar'),
    'كيا سيراتو 2016'
  );
});

test('isOrderEligibleForRating allows paid orders as well as delivered/completed orders', () => {
  assert.equal(isOrderEligibleForRating({ status: 'paid' }), true);
  assert.equal(isOrderEligibleForRating({ status: 'accepted', isPaid: true }), true);
  assert.equal(isOrderEligibleForRating({ status: 'accepted', manualCheckout: { paidAt: '2026-12-10T10:00:00Z' } }), true);
  assert.equal(isOrderEligibleForRating({ status: 'cancelled', manualCheckout: { paidAt: '2026-12-10T10:00:00Z' } }), false);
  assert.equal(isOrderEligibleForRating({ status: 'pending' }), false);
  assert.equal(isOrderEligibleForRating({ status: 'accepted' }), false);
});

test('buildBuyerOrderReminderWhatsAppUrl creates safe pre-filled WhatsApp reminder URLs without capability tokens', () => {
  const urlAr = buildBuyerOrderReminderWhatsAppUrl({
    order: { id: '12345678-abcd-efgh', orderNumber: 'ORD-4201', partName: 'تيل فرامل أمامي', quantity: 2 },
    sellerPhone: '01012345678',
    vehicleLabel: 'تويوتا كورولا (2008-2013)',
    language: 'ar'
  });
  assert.ok(urlAr.startsWith('https://wa.me/201012345678?text='));
  const decodedAr = decodeURIComponent(urlAr.split('?text=')[1]);
  assert.match(decodedAr, /#ORD-4201/);
  assert.match(decodedAr, /تيل فرامل أمامي/);
  assert.match(decodedAr, /تويوتا كورولا \(2008-2013\)/);
  assert.doesNotMatch(decodedAr, /quoteToken|sellerQuote/i);

  const urlEn = buildBuyerOrderReminderWhatsAppUrl({
    order: { id: '12345678-abcd-efgh', orderNumber: 'ORD-4201', partName: 'Front Brake Pads', quantity: 1 },
    sellerPhone: '01012345678',
    vehicleLabel: 'Toyota Corolla (2008-2013)',
    language: 'en'
  });
  const decodedEn = decodeURIComponent(urlEn.split('?text=')[1]);
  assert.match(decodedEn, /Order ID: #ORD-4201/);
  assert.match(decodedEn, /Front Brake Pads/);
  assert.equal(buildBuyerOrderReminderWhatsAppUrl({ order: { id: 'x' }, sellerPhone: '' }), '');
});

test('mapOrderRowToClient maps partType, condition, category, isConsumable, and sellerPhone', () => {
  const mapped = mapOrderRowToClient({
    id: 'ord-1',
    listing_id: 'list-1',
    part_name: 'طقم تيل فرامل أمامي أصلي',
    quantity: 1,
    status: 'pending',
    listing: {
      make: 'toyota',
      model: 'corolla_e150',
      year: '2008-2013',
      price: 1000,
      part_type: 'new',
      condition: 'جديد',
      category: 'brakes',
      seller_contact: '01098765432'
    }
  });
  assert.equal(mapped.listingPartType, 'new');
  assert.equal(mapped.listingCondition, 'جديد');
  assert.equal(mapped.listingCategory, 'brakes');
  assert.equal(mapped.isConsumable, true);
  assert.equal(mapped.sellerPhone, '01098765432');
});

test('POST /api/ratings/seller accepts paid orders and GET /api/buyer/orders enriches part type, consumable, and sellerPhone safely', async () => {
  const paidOrderId = crypto.randomUUID();
  const pendingOrderId = crypto.randomUUID();
  const listingId1 = 'list-paid-1';
  const listingId2 = 'list-pending-2';
  const sellerId = '33333333-3333-4333-8333-333333333333';
  const buyerId = '11111111-1111-4111-8111-111111111111';

  const orders = [
    {
      id: paidOrderId,
      listing_id: listingId1,
      seller_id: sellerId,
      buyer_id: buyerId,
      buyer_name: 'أحمد',
      seller_name: 'مركز الفرسان',
      part_name: 'طقم تيل فرامل أمامي أصلي',
      status: 'accepted',
      quantity: 1,
      created_at: '2026-12-10T10:00:00Z'
    },
    {
      id: pendingOrderId,
      listing_id: listingId2,
      seller_id: sellerId,
      buyer_id: buyerId,
      buyer_name: 'أحمد',
      seller_name: 'مركز الفرسان',
      part_name: 'دينامو',
      status: 'pending',
      quantity: 1,
      created_at: '2026-12-10T11:00:00Z'
    }
  ];

  const demoCheckoutOrders = [
    {
      order_id: paidOrderId,
      paid_at: '2026-12-10T10:30:00Z',
      shipment_started_at: null
    }
  ];
  const sellerRatings = [];

  const adminClient = {
    from(table) {
      let op = 'select';
      let insertData = null;
      const filters = [];
      let expectSingle = false;
      let expectMaybeSingle = false;
      const rowsByTable = {
        orders,
        listings: [
          { id: listingId1, part_type: 'new', condition: 'جديد', category: 'brakes', part_name: 'طقم تيل فرامل أمامي أصلي', seller_contact: '01012345678' },
          { id: listingId2, part_type: 'used', condition: 'مستعمل (استيراد)', category: 'electrical', part_name: 'دينامو', seller_contact: '' }
        ],
        demo_checkout_orders: demoCheckoutOrders,
        admin_audit_logs: [],
        seller_ratings: sellerRatings,
        buyer_ratings: [],
        seller_profiles: [{ id: sellerId, store_name: 'مركز الفرسان', phone: '01012345678' }],
        buyer_profiles: [{ id: buyerId, buyer_name: 'أحمد', phone: '01111111111' }],
        admins: []
      };
      const exec = () => {
        const list = rowsByTable[table] || [];
        if (op === 'insert') {
          const item = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...insertData };
          list.push(item);
          return { data: expectSingle ? item : [item], error: null };
        }
        const matched = list.filter(row => filters.every(fn => fn(row)));
        if (expectSingle) return { data: matched[0] || null, error: matched[0] ? null : { code: 'PGRST116' } };
        if (expectMaybeSingle) return { data: matched[0] || null, error: null };
        return { data: matched, error: null };
      };
      const builder = {
        select() { return builder; },
        insert(payload) { op = 'insert'; insertData = payload; return builder; },
        eq(col, val) { filters.push(r => String(r?.[col] ?? '') === String(val ?? '')); return builder; },
        in(col, vals) {
          const set = new Set((vals || []).map(v => String(v)));
          filters.push(r => set.has(String(r?.[col] ?? '')));
          return builder;
        },
        order() { return builder; },
        limit() { return builder; },
        single() { expectSingle = true; return Promise.resolve(exec()); },
        maybeSingle() { expectMaybeSingle = true; return Promise.resolve(exec()); },
        then(onFulfilled, onRejected) {
          return Promise.resolve(exec()).then(onFulfilled, onRejected);
        }
      };
      return builder;
    }
  };

  const app = createApp({
    env: { NODE_ENV: 'test', APP_URL: 'http://127.0.0.1:3000', PROTOTYPE_CHECKOUT_ENABLED: 'true' },
    verifyIdToken: async () => ({ uid: buyerId, email: '01111111111@buyer-login.souqalasli.com', isAnonymous: false }),
    getAdminClient: () => adminClient
  });

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const resOrders = await fetch(`http://127.0.0.1:${port}/api/buyer/orders`, {
      headers: { Authorization: 'Bearer test-token' }
    });
    assert.equal(resOrders.status, 200);
    const bodyOrders = await resOrders.json();
    assert.equal(bodyOrders.orders.length, 2);
    const paidRow = bodyOrders.orders.find(o => o.id === paidOrderId);
    const pendingRow = bodyOrders.orders.find(o => o.id === pendingOrderId);
    assert.equal(paidRow.listingPartType, 'new');
    assert.equal(paidRow.isConsumable, true);
    assert.equal(paidRow.sellerPhone, '01012345678');
    assert.equal(pendingRow.listingPartType, 'used');
    assert.equal(pendingRow.isConsumable, false);
    assert.equal(pendingRow.sellerPhone, '01012345678');
    assert.equal(paidRow.sellerQuoteToken, undefined);
    assert.equal(paidRow.sellerQuoteUrl, undefined);

    const resPaid = await fetch(`http://127.0.0.1:${port}/api/ratings/seller`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
      body: JSON.stringify({ orderId: paidOrderId, rating: 5, reviewText: 'تم الدفع والتأكيد بسرعة' })
    });
    assert.equal(resPaid.status, 201);
    const bodyPaid = await resPaid.json();
    assert.equal(bodyPaid.rating.rating, 5);

    const resPending = await fetch(`http://127.0.0.1:${port}/api/ratings/seller`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
      body: JSON.stringify({ orderId: pendingOrderId, rating: 4 })
    });
    assert.equal(resPending.status, 400);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('buyer_account includes status filter tabs, search, condition/type badges, formatting, WhatsApp remind, Rate Seller, Reorder, and responsive mobile cards', () => {
  for (const requiredId of [
    'id="buyer-orders-active-summary"',
    'id="buyer-orders-toolbar"',
    'id="buyer-orders-filter-tabs"',
    'data-order-filter="all"',
    'data-order-filter="pending"',
    'data-order-filter="active"',
    'data-order-filter="completed"',
    'data-order-filter="cancelled"',
    'id="buyer-orders-search"',
    'id="buyer-orders-search-clear"',
    'data-preserve-language',
    'block md:hidden',
    'hidden md:block',
    'data-order-part-type-badge',
    'data-wa-remind',
    'data-reorder-order',
    'data-open-rate-seller',
    'data-order-status-cell',
    'data-order-actions-cell',
    'placeholder="ابحث برقم الطلب، اسم القطعة، أو موديل السيارة..."',
    'id="buyer-reputation-badge" class="hidden inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-900"',
    'id="buyer-orders-active-summary" data-preserve-language class="hidden inline-flex items-center rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-800 tabular-nums"'
  ]) {
    assert.ok(buyerAccountHtml.includes(requiredId), `Missing ${requiredId} in buyer_account/code.html`);
  }

  // Verify duplicate small "مرحبًا" label above #buyer-account-heading is removed
  assert.doesNotMatch(buyerAccountHtml, /<p class="text-sm text-slate-500">مرحبًا<\/p>/);
  // Verify Rate Seller uses clean white outlined style with gold star, not solid amber button
  assert.doesNotMatch(buyerAccountHtml, /data-open-rate-seller=[\s\S]{0,120}bg-amber-500/);
  assert.match(buyerAccountHtml, /data-open-rate-seller=[\s\S]{0,180}bg-white border border-slate-300/);
  // Verify table separates Status and Actions headers
  assert.match(buyerAccountHtml, /isEn \? "Status" : "حالة الطلب"/);
  assert.match(buyerAccountHtml, /isEn \? "Actions" : "الإجراءات"/);

  // Verify English translations exist for toolbar strings
  assert.equal(localesEn['مدفوع / نشط'], 'Paid / Active');
  assert.equal(localesEn['تصفية الطلبات حسب الحالة'], 'Filter orders by status');
  assert.equal(localesEn['ابحث برقم الطلب، اسم القطعة، أو موديل السيارة...'], 'Search by Order ID (#ORD...), part name, or car model...');

  // Verify product_info_page supports ?qty= prefill on ?order=1 return/reorder
  assert.match(productInfoHtml, /const prefillQty = Number\(params\.get\("qty"\)\);/);

  // Evaluate pure helper functions extracted from buyer_account/code.html
  const extractFn = name => {
    const m = buyerAccountHtml.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n    \\}`));
    assert.ok(m, `Missing function ${name}`);
    return m[0];
  };
  const ctx = {
    parsePartCondition: ({ partType, condition }) => {
      if (partType === 'new' || condition === 'جديد') return { partType: 'new' };
      return { partType: 'used' };
    },
    isConsumablePart,
    getOrderNumber: o => o.orderNumber || 'ORD-100',
    formatVehicleDisplay,
    normalizeVehicleSearchText: s => String(s || '').toLowerCase().trim()
  };
  runInNewContext([
    extractFn('resolveOrderFilterBucket'),
    extractFn('resolveOrderPartTypeBadge'),
    extractFn('formatOrderPrice'),
    extractFn('orderMatchesSearchQuery'),
    'this.resolveOrderFilterBucket = resolveOrderFilterBucket;',
    'this.resolveOrderPartTypeBadge = resolveOrderPartTypeBadge;',
    'this.formatOrderPrice = formatOrderPrice;',
    'this.orderMatchesSearchQuery = orderMatchesSearchQuery;'
  ].join('\n'), ctx);

  assert.equal(ctx.resolveOrderFilterBucket({ status: 'pending' }), 'pending');
  assert.equal(ctx.resolveOrderFilterBucket({ status: 'accepted', manualCheckout: { paidAt: '2026-12-01' } }), 'active');
  assert.equal(ctx.resolveOrderFilterBucket({ status: 'delivered' }), 'completed');
  assert.equal(ctx.resolveOrderFilterBucket({ status: 'declined' }), 'cancelled');

  assert.equal(ctx.resolveOrderPartTypeBadge({ partName: 'تيل فرامل أمامي' }, false).label, 'استهلاكي');
  assert.equal(ctx.resolveOrderPartTypeBadge({ partName: 'تيل فرامل أمامي' }, true).label, 'Consumable');
  assert.equal(ctx.resolveOrderPartTypeBadge({ partName: 'فانوس أمامي', listingPartType: 'new' }, false).label, 'جديد');
  assert.equal(ctx.resolveOrderPartTypeBadge({ partName: 'فانوس أمامي', listingPartType: 'new' }, true).label, 'New');
  assert.equal(ctx.resolveOrderPartTypeBadge({ partName: 'فانوس أمامي', listingPartType: 'used' }, false).label, 'مستعمل (استيراد)');
  assert.equal(ctx.resolveOrderPartTypeBadge({ partName: 'فانوس أمامي', listingPartType: 'used' }, true).label, 'Used');

  assert.equal(ctx.formatOrderPrice(1000, true), '1,000 EGP');
  assert.match(ctx.formatOrderPrice(1000, false), /ج\.م$/);
  assert.ok(!ctx.formatOrderPrice(1000, false).includes('\u066c'));

  assert.equal(
    ctx.orderMatchesSearchQuery(
      { id: '1', orderNumber: 'ORD-99', partName: 'تيل فرامل', listingMake: 'toyota', listingModel: 'corolla_e150', listingYear: '2008-2013' },
      'ord-99'
    ),
    true
  );
  assert.equal(
    ctx.orderMatchesSearchQuery(
      { id: '1', orderNumber: 'ORD-99', partName: 'تيل فرامل', listingMake: 'toyota', listingModel: 'corolla_e150', listingYear: '2008-2013' },
      'كورولا'
    ),
    true
  );
  assert.equal(
    ctx.orderMatchesSearchQuery(
      { id: '1', orderNumber: 'ORD-99', partName: 'تيل فرامل', listingMake: 'toyota', listingModel: 'corolla_e150', listingYear: '2008-2013' },
      'مرسيدس'
    ),
    false
  );
});

test('buyer_account prevents auth screen flash before session hydration', () => {
  assert.match(buyerAccountHtml, /<div id="buyer-auth-entry" class="hidden">/);
  assert.match(buyerAccountHtml, /id="buyer-auth-loading"/);

  const bootScriptMatch = buyerAccountHtml.match(/<\/main>\s*<script>\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(bootScriptMatch, 'Missing synchronous pre-paint session check script after </main>');
  const bootScript = bootScriptMatch[1];

  const runBoot = storedJson => {
    const makeNode = initialHidden => {
      const classes = new Set(initialHidden ? ['hidden'] : []);
      return {
        classes,
        classList: {
          add(c) { classes.add(c); },
          remove(c) { classes.delete(c); }
        }
      };
    };
    const els = {
      'buyer-auth-entry': makeNode(true),
      'buyer-account-panel': makeNode(true),
      'buyer-auth-loading': makeNode(false)
    };
    runInNewContext(bootScript, {
      localStorage: { getItem: key => (key === 'souq_alasli_supabase_auth' ? storedJson : null) },
      document: { getElementById: id => els[id] || null }
    });
    return {
      authHidden: els['buyer-auth-entry'].classes.has('hidden'),
      accountHidden: els['buyer-account-panel'].classes.has('hidden'),
      loadingHidden: els['buyer-auth-loading'].classes.has('hidden')
    };
  };

  // Cached buyer session immediately reveals account/orders skeleton with zero auth flash
  assert.deepEqual(
    runBoot(JSON.stringify({ user: { email: '01012345678@buyer-login.souqalasli.com', is_anonymous: false } })),
    { authHidden: true, accountHidden: false, loadingHidden: true }
  );
  // Google buyer with account_type metadata immediately reveals account/orders skeleton
  assert.deepEqual(
    runBoot(JSON.stringify({ user: { email: 'buyer@gmail.com', is_anonymous: false, user_metadata: { account_type: 'buyer' } } })),
    { authHidden: true, accountHidden: false, loadingHidden: true }
  );
  // Logged-out guest with no stored session immediately reveals auth entry
  assert.deepEqual(runBoot(null), { authHidden: false, accountHidden: true, loadingHidden: true });
  // Ambiguous/non-buyer session keeps auth entry hidden behind loading skeleton until onAuthStateChanged resolves
  assert.deepEqual(
    runBoot(JSON.stringify({ user: { email: '01099999999@phone-login.souqalasli.com', is_anonymous: false } })),
    { authHidden: true, accountHidden: true, loadingHidden: false }
  );
});

