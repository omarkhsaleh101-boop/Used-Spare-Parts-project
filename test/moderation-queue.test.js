import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createApp } from '../server.js';
import { SUPER_ADMIN_EMAIL } from '../src/shared/server/supabase-server.js';
import {
  computeModerationHints,
  isPendingSeller,
  median,
  normalizeEgyptianPhone,
  normalizeListingTitle,
  planListingTransition,
  planSellerTransition,
  validateModerationDecision
} from '../src/features/admin/moderation-queue.js';

const uid = n => `${String(n).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('title/phone normalization is forgiving for Egyptian Arabic', () => {
  assert.equal(normalizeListingTitle('  طرمبة  بنزين!! '), normalizeListingTitle('طرمبه بنزين'));
  assert.equal(normalizeListingTitle('إكصدام أمامي'), normalizeListingTitle('اكصدام امامى'));
  assert.equal(normalizeEgyptianPhone('+20 101 234 5678'), '01012345678');
  assert.equal(normalizeEgyptianPhone('٠١٠١٢٣٤٥٦٧٨'), '01012345678');
  assert.equal(normalizeEgyptianPhone('12345'), '');
  assert.equal(median([100, 300, 200]), 200);
  assert.equal(median([100, 200]), 150);
  assert.equal(median([]), null);
});

test('hints: duplicate title/photo, shared phone, no photo', () => {
  const sellers = [
    { id: uid(1), phone: '01012345678', created_at: '2020-01-01T00:00:00Z' },
    { id: uid(2), phone: '+201012345678', created_at: '2020-01-01T00:00:00Z' }
  ];
  const listings = [
    { id: uid(11), seller_id: uid(1), part_name: 'طرمبة بنزين', status: 'pending', price: 100, category: 'محرك', photo_urls: ['https://x/a.jpg'] },
    { id: uid(12), seller_id: uid(1), part_name: 'طرمبه بنزين!', status: 'pending', price: 110, category: 'محرك', photo_urls: ['https://x/b.jpg'] },
    { id: uid(13), seller_id: uid(2), part_name: 'ردياتير', status: 'approved', price: 500, category: 'تبريد', photo_urls: ['https://x/a.jpg'] },
    { id: uid(14), seller_id: uid(2), part_name: 'مراية', status: 'pending', price: 50, category: 'بودي', photo_urls: [] },
    // rejected listings never generate hints
    { id: uid(15), seller_id: uid(1), part_name: 'طرمبة بنزين', status: 'rejected', price: 100, category: 'محرك', photo_urls: [] }
  ];
  const { listingHints, sellerHints } = computeModerationHints({ listings, sellers });
  const types = id => (listingHints.get(id) || []).map(h => h.type);
  assert.ok(types(uid(11)).includes('duplicate_title'));
  assert.ok(types(uid(11)).includes('duplicate_photo'));
  assert.ok(types(uid(11)).includes('shared_phone'));
  assert.ok(types(uid(13)).includes('duplicate_photo'));
  assert.ok(!types(uid(13)).includes('duplicate_title'));
  assert.deepEqual(types(uid(14)).sort(), ['no_photo', 'shared_phone']);
  assert.equal(listingHints.has(uid(15)), false);
  assert.ok((sellerHints.get(uid(1)) || []).some(h => h.type === 'shared_phone'));
  // hints carry both locales
  assert.ok(listingHints.get(uid(11)).every(h => h.ar && h.en));
});

test('hints: price outlier needs enough samples; new seller with many listings', () => {
  const now = Date.parse('2026-12-17T00:00:00Z');
  const sellers = [{ id: uid(1), phone: '01012345678', created_at: '2026-12-15T00:00:00Z' }];
  const listings = [];
  for (let i = 0; i < 6; i++) {
    listings.push({ id: uid(100 + i), seller_id: uid(9), part_name: `قطعة ${i}`, status: 'approved', price: 1000, category: 'محرك', subcategory: 'طرمبة', photo_urls: ['https://x/p.jpg'] });
  }
  listings.push({ id: uid(200), seller_id: uid(9), part_name: 'غالية أوي', status: 'pending', price: 9000, category: 'محرك', subcategory: 'طرمبة', photo_urls: ['https://x/q.jpg'] });
  listings.push({ id: uid(201), seller_id: uid(9), part_name: 'سعر عادي', status: 'pending', price: 1200, category: 'محرك', subcategory: 'طرمبة', photo_urls: ['https://x/r.jpg'] });
  // tiny category: no outlier judgement
  listings.push({ id: uid(202), seller_id: uid(9), part_name: 'نادرة', status: 'pending', price: 99999, category: 'نادر', photo_urls: ['https://x/s.jpg'] });
  for (let i = 0; i < 10; i++) {
    listings.push({ id: uid(300 + i), seller_id: uid(1), part_name: `إعلان ${i}`, status: 'pending', price: 100, category: 'بودي', photo_urls: ['https://x/t.jpg'] });
  }
  const { listingHints, sellerHints } = computeModerationHints({ listings, sellers, now });
  const outlier = (listingHints.get(uid(200)) || []).find(h => h.type === 'price_outlier');
  assert.ok(outlier);
  assert.equal(outlier.categoryMedian, 1000);
  assert.ok(!(listingHints.get(uid(201)) || []).some(h => h.type === 'price_outlier'));
  assert.ok(!(listingHints.get(uid(202)) || []).some(h => h.type === 'price_outlier'));
  assert.ok((sellerHints.get(uid(1)) || []).some(h => h.type === 'new_seller_many_listings'));
  assert.ok((listingHints.get(uid(300)) || []).some(h => h.type === 'new_seller_many_listings'));
});

test('decision validation + transitions', () => {
  assert.equal(validateModerationDecision({ ids: [uid(1)], decision: 'rejected', reason: 'x' }).ok, false);
  assert.equal(validateModerationDecision({ ids: [uid(1)], decision: 'rejected', reason: 'صور مش واضحة' }).ok, true);
  assert.equal(validateModerationDecision({ ids: [], decision: 'approved' }).ok, false);
  assert.equal(validateModerationDecision({ ids: [uid(1), uid(1)], decision: 'approved' }).ids.length, 1);
  assert.equal(validateModerationDecision({ ids: Array.from({ length: 101 }, (_, i) => uid(i + 1)), decision: 'approved' }).ok, false);

  assert.deepEqual(planListingTransition('pending', 'approved').patch, { status: 'approved', rejection_reason: null });
  assert.equal(planListingTransition('approved', 'rejected', 'سبب').patch.is_available, false);
  assert.equal(planListingTransition('rejected', 'approved').ok, true);
  assert.equal(planListingTransition('approved', 'approved').ok, false);
  assert.equal(planListingTransition('weird', 'approved').ok, false);

  assert.deepEqual(planSellerTransition({ is_verified: false, is_suspended: false }, 'approved').patch, { is_verified: true, is_suspended: false });
  assert.deepEqual(planSellerTransition({ is_verified: false, is_suspended: false }, 'rejected').patch, { is_verified: false, is_suspended: true });
  assert.equal(planSellerTransition({ is_verified: true, is_suspended: false }, 'approved').ok, false);
  assert.equal(isPendingSeller({ is_verified: false, is_suspended: false }), true);
  assert.equal(isPendingSeller({ is_verified: false, is_suspended: true }), false);
  assert.equal(isPendingSeller({ is_verified: true, is_suspended: false }), false);
});

// --- Endpoint integration with a mock admin client ---
function createMock(state) {
  const auditInserts = [];
  const builder = table => {
    let op = 'select'; let payload = null; const filters = [];
    const rows = () => state[table] || [];
    const match = row => filters.every(f => f.op === 'eq' ? row[f.col] === f.val : f.val.includes(row[f.col]));
    const execute = async () => {
      if (table === 'admin_audit_logs' && op === 'insert') { auditInserts.push(payload); return { data: payload, error: null }; }
      if (op === 'update') { rows().filter(match).forEach(r => Object.assign(r, payload)); return { data: null, error: null }; }
      return { data: rows().filter(match), error: null };
    };
    const b = {
      select() { return b; },
      insert(v) { op = 'insert'; payload = v; return b; },
      update(v) { op = 'update'; payload = v; return b; },
      eq(col, val) { filters.push({ op: 'eq', col, val }); return b; },
      in(col, val) { filters.push({ op: 'in', col, val }); return b; },
      order() { return b; },
      limit() { return b; },
      async maybeSingle() { const r = await execute(); return { data: r.data?.[0] || null, error: null }; },
      then(res, rej) { return execute().then(res, rej); }
    };
    return b;
  };
  return { auditInserts, client: { from: builder, auth: { admin: { listUsers: async () => ({ data: { users: [] }, error: null }) } } } };
}

test('moderation endpoints: authz, queue hints, bulk approve/reject + audit', async () => {
  const ADMIN = uid(1); const SELLER = uid(2); const PENDING_SELLER = uid(3);
  const state = {
    admins: [{ user_id: ADMIN, email: 'ops@souqalasli.com', role: 'admin' }],
    seller_profiles: [
      { id: SELLER, seller_name: 'حسام', store_name: 'الفرسان', phone: '01012345678', is_verified: true, is_suspended: false, created_at: '2026-01-01T00:00:00Z' },
      { id: PENDING_SELLER, seller_name: 'جديد', store_name: 'محل جديد', phone: '+201012345678', is_verified: false, is_suspended: false, created_at: '2026-12-16T00:00:00Z' }
    ],
    listings: [
      { id: uid(11), seller_id: PENDING_SELLER, part_name: 'طرمبة بنزين', status: 'pending', price: 100, category: 'محرك', photo_urls: [], created_at: '2026-12-16T00:00:00Z' },
      { id: uid(12), seller_id: SELLER, part_name: 'ردياتير', status: 'pending', price: 500, category: 'تبريد', photo_urls: ['https://x/a.jpg'], created_at: '2026-12-15T00:00:00Z' },
      { id: uid(13), seller_id: SELLER, part_name: 'مراية', status: 'approved', price: 200, category: 'بودي', photo_urls: ['https://x/b.jpg'], created_at: '2026-12-16T00:00:00Z' }
    ]
  };
  const mock = createMock(state);
  const tokens = {
    'admin-token': { uid: ADMIN, email: 'ops@souqalasli.com', isAnonymous: false },
    'seller-token': { uid: SELLER, email: 'seller@example.com', isAnonymous: false }
  };
  const app = createApp({
    env: { SUPABASE_SECRET_KEY: 'test' },
    logger: { error() {}, warn() {}, info() {} },
    verifyIdToken: async t => { if (tokens[t]) return tokens[t]; throw new Error('bad'); },
    getAdminClient: () => mock.client
  });
  const server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, token, body) => fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  try {
    assert.equal((await call('/api/admin/moderation-queue')).status, 401);
    assert.equal((await call('/api/admin/moderation-queue', 'seller-token')).status, 403);
    assert.equal((await call('/api/admin/moderation/listings', 'seller-token', { ids: [uid(11)], decision: 'approved' })).status, 403);
    assert.equal((await call('/api/admin/moderation/sellers', null, { ids: [PENDING_SELLER], decision: 'approved' })).status, 401);

    const queue = await (await call('/api/admin/moderation-queue', 'admin-token')).json();
    assert.equal(queue.counts.pendingSellers, 1);
    assert.equal(queue.counts.pendingListings, 2);
    assert.equal(queue.recentListings.length, 1);
    assert.ok(queue.pendingSellers[0].hints.some(h => h.type === 'shared_phone'));
    assert.ok(queue.pendingListings.find(l => l.id === uid(11)).hints.some(h => h.type === 'no_photo'));

    // reject without reason -> 400, nothing changes
    assert.equal((await call('/api/admin/moderation/listings', 'admin-token', { ids: [uid(11)], decision: 'rejected', reason: '' })).status, 400);
    assert.equal(state.listings[0].status, 'pending');

    // bulk approve one pending + one already approved (honest per-item result)
    const bulk = await (await call('/api/admin/moderation/listings', 'admin-token', { ids: [uid(12), uid(13)], decision: 'approved' })).json();
    assert.equal(bulk.updated, 1);
    assert.equal(bulk.results.find(r => r.id === uid(13)).ok, false);
    assert.equal(state.listings[1].status, 'approved');

    // reject listing with reason + audit
    const rej = await (await call('/api/admin/moderation/listings', 'admin-token', { ids: [uid(11)], decision: 'rejected', reason: 'مفيش صور للقطعة' })).json();
    assert.equal(rej.updated, 1);
    assert.equal(state.listings[0].status, 'rejected');
    assert.equal(state.listings[0].rejection_reason, 'مفيش صور للقطعة');
    assert.equal(state.listings[0].is_available, false);
    assert.ok(mock.auditInserts.some(a => a.action === 'listing.reject' && a.details.reason === 'مفيش صور للقطعة'));

    // reject pending seller -> unverified + suspended, reason in audit
    const sellerRej = await (await call('/api/admin/moderation/sellers', 'admin-token', { ids: [PENDING_SELLER], decision: 'rejected', reason: 'رقم مكرر ومفيش بيانات محل' })).json();
    assert.equal(sellerRej.updated, 1);
    assert.equal(state.seller_profiles[1].is_verified, false);
    assert.equal(state.seller_profiles[1].is_suspended, true);
    assert.ok(mock.auditInserts.some(a => a.action === 'seller.reject' && a.target_id === PENDING_SELLER));

    // approve brings them back verified + unsuspended
    const sellerOk = await (await call('/api/admin/moderation/sellers', 'admin-token', { ids: [PENDING_SELLER], decision: 'approved' })).json();
    assert.equal(sellerOk.updated, 1);
    assert.equal(state.seller_profiles[1].is_verified, true);
    assert.equal(state.seller_profiles[1].is_suspended, false);
    assert.ok(mock.auditInserts.some(a => a.action === 'seller.approve'));
  } finally {
    await new Promise(r => server.close(r));
  }
});

test('admin UI wires the moderation queue tab and SW cache is bumped', async () => {
  const html = await readFile(new URL('../admin/code.html', import.meta.url), 'utf8');
  const js = await readFile(new URL('../src/features/admin/moderation-queue-tab.js', import.meta.url), 'utf8');
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(html.includes('data-admin-panel="moderation"'));
  assert.ok(html.includes('data-admin-tab="moderation"'));
  assert.equal(/[\u0600-\u06FF]/.test(html), false, 'admin chrome stays English-only; Arabic arrives via hint data');
  assert.ok(js.includes('/api/admin/moderation-queue'));
  assert.ok(js.includes('escapeHtml(h.ar'));
  assert.ok(sw.includes('seller-app-shell-v181'));
  assert.ok(SUPER_ADMIN_EMAIL.includes('@'));
});
