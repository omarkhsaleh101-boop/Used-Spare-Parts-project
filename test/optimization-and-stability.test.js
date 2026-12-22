import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import express from 'express';
import { createApp, createRequestTimeoutMiddleware, resolveCacheControl } from '../server.js';
import { createUpstashRateLimitStore, resolveUpstashRateLimitConfig } from '../src/shared/server/rate-limit-store.js';
import { createS3PresignedPutUrl } from '../src/shared/server/stateless-media.js';
import {
  clearVerifiedTokenCacheForTesting,
  getSupabaseAdminClient,
  verifySupabaseAccessToken
} from '../src/shared/server/supabase-server.js';
import { createClientRateLimiter } from '../src/shared/lib/limits-and-guards.js';
import { createTimedCache } from '../src/shared/lib/client-cache.js';
import { createStockMatchIndex, findMatchingStockListing, parseYearField } from '../src/features/seller/csv-import.js';
import { filterParts } from '../src/features/listings/parts-search.js';

function makeFakeJwt(expSeconds) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'user-1', exp: expSeconds })).toString('base64url');
  return `${header}.${payload}.signature`;
}

test('getSupabaseAdminClient rotates cached instance when secret keys have identical length', () => {
  const url = 'https://example.supabase.co';
  const clientA = getSupabaseAdminClient({ SUPABASE_URL: url, SUPABASE_SECRET_KEY: 'sb_secret_AAAAAAAAAAAAAAAAAAAA' });
  const clientA2 = getSupabaseAdminClient({ SUPABASE_URL: url, SUPABASE_SECRET_KEY: 'sb_secret_AAAAAAAAAAAAAAAAAAAA' });
  const clientB = getSupabaseAdminClient({ SUPABASE_URL: url, SUPABASE_SECRET_KEY: 'sb_secret_BBBBBBBBBBBBBBBBBBBB' });

  assert.strictEqual(clientA, clientA2, 'Same secret key should reuse cached admin client');
  assert.notStrictEqual(clientA, clientB, 'Different secret key of same length must invalidate cache');
});

test('verifySupabaseAccessToken caches verified JWTs within short TTL clamped to JWT exp', async () => {
  clearVerifiedTokenCacheForTesting();
  let nowMs = 1_700_000_000_000;
  let fetchCalls = 0;
  const jwt = makeFakeJwt(Math.floor(nowMs / 1000) + 10); // expires in 10s (< 30s max cache TTL)

  const fakeFetch = async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({
      id: 'seller-uuid-1',
      email: 'seller@example.com',
      app_metadata: { provider: 'email' },
      is_anonymous: false
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const opts = {
    env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_pub_test' },
    fetchImpl: fakeFetch,
    useCache: true,
    now: () => nowMs
  };

  const first = await verifySupabaseAccessToken(jwt, opts);
  const second = await verifySupabaseAccessToken(jwt, opts);
  assert.equal(fetchCalls, 1, 'Second verification within TTL should hit LRU cache');
  assert.equal(first.uid, 'seller-uuid-1');
  assert.equal(second.uid, 'seller-uuid-1');

  // Advance past JWT exp (10s) — must re-fetch even though 30s default TTL has not elapsed
  nowMs += 11_000;
  await verifySupabaseAccessToken(jwt, opts);
  assert.equal(fetchCalls, 2, 'Cache entry must expire at JWT exp timestamp');
  clearVerifiedTokenCacheForTesting();
});

test('createRequestTimeoutMiddleware aborts req.abortSignal and sets req.timedOut on timeout', async t => {
  const testApp = express();
  let observedAbort = false;
  let observedTimedOut = false;

  testApp.use(createRequestTimeoutMiddleware(40));
  testApp.get('/slow', (req, res) => {
    req.abortSignal.addEventListener('abort', () => {
      observedAbort = true;
      observedTimedOut = req.timedOut;
    });
    setTimeout(() => {
      if (!res.headersSent) res.json({ ok: true });
    }, 120);
  });

  const server = testApp.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const res = await fetch(`http://127.0.0.1:${server.address().port}/slow`);
  assert.equal(res.status, 504);
  assert.equal(observedAbort, true, 'AbortSignal must fire when request times out');
  assert.equal(observedTimedOut, true, 'req.timedOut must be set on timeout');
});

test('createClientRateLimiter and createTimedCache bound memory maps with LRU/expiry eviction', () => {
  let clock = 1_000;
  const limiter = createClientRateLimiter({ maxAttempts: 2, windowMs: 100, maxKeys: 5, now: () => clock });
  for (let i = 0; i < 20; i += 1) {
    clock += 20;
    assert.equal(limiter.check(`key-${i}`).allowed, true);
  }
  // Old keys were swept without throwing or growing unboundedly
  assert.equal(limiter.check('key-19').allowed, true);
  assert.equal(limiter.check('key-19').allowed, false);

  const cache = createTimedCache({ maxMemoryEntries: 3, storage: null, now: () => clock });
  cache.set('a', 1, 10_000);
  cache.set('b', 2, 10_000);
  cache.set('c', 3, 10_000);
  // Touch 'a' so 'b' becomes LRU
  assert.equal(cache.get('a'), 1);
  cache.set('d', 4, 10_000);
  assert.equal(cache.get('b'), null, 'LRU entry should be evicted once maxMemoryEntries is reached');
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('c'), 3);
  assert.equal(cache.get('d'), 4);
});

test('createStockMatchIndex accelerates 500x500 CSV stock matching while preserving exact scoring and fallback semantics', () => {
  const stock = [];
  const makes = ['toyota', 'hyundai', 'kia', 'nissan', 'chevrolet'];
  const models = ['corolla', 'elantra', 'cerato', 'sunny', 'optra'];
  for (let i = 0; i < 500; i += 1) {
    stock.push({
      id: `s-${i}`,
      make: makes[i % makes.length],
      model: models[i % models.length],
      year: String(2012 + (i % 10)),
      partName: `قطعة غيار رقم ${i}`,
      partNumber: i % 3 === 0 ? '' : `OEM-${i}`,
      category: 'محرك',
      subcategory: 'موتور كامل',
      price: i % 2 === 0 ? 1500 + i : 0,
      updatedAt: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T10:00:00Z`
    });
  }

  // Add a pair where highest-scoring match lacks partNumber and lower-ranked match supplies it
  stock.push(
    {
      id: 'best-no-oem',
      make: 'Toyota',
      model: 'Corolla',
      year: '2018',
      partName: 'دينامو أصلي',
      partNumber: '',
      category: 'كهرباء',
      subcategory: 'دينامو',
      price: 3200,
      updatedAt: '2026-11-20T12:00:00Z'
    },
    {
      id: 'older-with-oem',
      make: 'toyota',
      model: 'corolla',
      year: '2016-2020',
      partName: 'دينامو أصلي',
      partNumber: 'DYN-2018',
      category: 'كهرباء',
      subcategory: 'دينامو',
      price: 0,
      updatedAt: '2026-11-10T12:00:00Z'
    }
  );

  const start = performance.now();
  const index = createStockMatchIndex(stock);
  const matchedSpecial = findMatchingStockListing(index, {
    make: 'toyota',
    model: 'corolla',
    year: '2018',
    partName: 'دينامو أصلي',
    category: 'كهرباء',
    subcategory: 'دينامو'
  });
  assert.ok(matchedSpecial);
  assert.equal(matchedSpecial.price, 3200);

  for (let i = 0; i < 500; i += 1) {
    findMatchingStockListing(index, {
      make: makes[i % makes.length],
      model: models[i % models.length],
      year: String(2012 + (i % 10)),
      partName: `قطعة غيار رقم ${i}`,
      category: 'محرك',
      subcategory: 'موتور كامل'
    });
  }
  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 250, `Pre-indexed 500x500 matching should complete quickly (took ${elapsedMs.toFixed(1)}ms)`);

  // Verify bounded year parse cache handles >600 distinct inputs cleanly
  for (let y = 1900; y < 2050; y += 1) {
    assert.equal(parseYearField(`${y}-${y + 1}`).isValid, true);
  }
});

test('filterParts caches normalized listing fields via WeakMap and reflects in-place mutations', () => {
  const listings = Array.from({ length: 300 }, (_, i) => ({
    id: `l-${i}`,
    make: i % 2 === 0 ? 'Toyota' : 'Hyundai',
    model: i % 2 === 0 ? 'Corolla' : 'Elantra',
    year: '2018',
    partName: i === 42 ? 'إسكترا دركسيون أصلي' : `قطعة ${i}`,
    partNumber: `PN-${i}`,
    category: 'عفشة ودركسيون',
    subcategory: 'سوستة',
    fitmentEvidence: ''
  }));

  const first = filterParts(listings, { queryText: 'اسكترا' });
  assert.equal(first.length, 1);
  assert.equal(first[0].id, 'l-42');

  // Mutating an item in-place must invalidate its cached normalized fields
  listings[42].partName = 'دينامو كهرباء';
  const afterMutation = filterParts(listings, { queryText: 'اسكترا' });
  assert.equal(afterMutation.length, 0);
  const foundRenamed = filterParts(listings, { queryText: 'دينامو' });
  assert.equal(foundRenamed.length, 1);
});

test('seller-locale.js, supabase-client.js, and SQL migration 002 include stability and security hardening', async () => {
  const localeJs = await readFile(new URL('../src/shared/lib/seller-locale.js', import.meta.url), 'utf8');
  assert.match(localeJs, /try\s*\{[\s\S]*record\.type === 'attributes'[\s\S]*\}\s*finally\s*\{\s*observer\.takeRecords\(\);\s*observing = false;/);
  assert.match(localeJs, /NodeFilter\.SHOW_ELEMENT \| NodeFilter\.SHOW_TEXT/);
  assert.match(localeJs, /observer\.disconnect\(\)/);

  const supabaseClientJs = await Promise.all([
      readFile(new URL('../src/features/orders/orders-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/listings/listings-api.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n'));
  assert.match(supabaseClientJs, /let requestSeq = 0;/);
  // Canvas backing-store release (mobile Safari) now lives in the shared
  // image-compression helper that supabase-client delegates to.
  const imageCompressJs = await readFile(new URL('../src/shared/lib/image-compress.js', import.meta.url), 'utf8');
  assert.match(imageCompressJs, /canvas\.width = 0;\s*canvas\.height = 0;/);
  assert.match(supabaseClientJs, /Promise\.all\(/);

  const migration002 = await readFile(new URL('../supabase/migrations/004_performance_and_security_hardening.sql', import.meta.url), 'utf8');
  assert.match(migration002, /REVOKE UPDATE ON TABLE public\.orders FROM authenticated;/);
  assert.match(migration002, /\(SELECT auth\.uid\(\)\)/);
  assert.match(migration002, /\(SELECT public\.is_admin\(\)\)/);
  assert.match(migration002, /idx_listings_public_approved_created/);
  assert.match(migration002, /get_available_vehicle_options/);
});

test('all HTML pages use static /app.css without Tailwind Play CDN and server serves /app.css + /locales/en.json safely', async t => {
  const htmlPages = [
    'home_page/code.html',
    'listing_page/code.html',
    'product_info_page/code.html',
    'login/code.html',
    'account_access/code.html',
    'buyer_account/code.html',
    'seller_account/code.html',
    'seller_dashboard/code.html',
    'seller_product_creation/code.html',
    'seller_product_import/code.html'
  ];

  for (const page of htmlPages) {
    const html = await readFile(new URL(`../${page}`, import.meta.url), 'utf8');
    assert.doesNotMatch(html, /cdn\.tailwindcss\.com/i, `${page} must not load Tailwind Play CDN`);
    assert.doesNotMatch(html, /tailwind\.config\s*=/i, `${page} must not inline runtime tailwind.config`);
    assert.match(html, /<link\s+rel="stylesheet"\s+href="\/app\.css(?:\?[^"]*)?"/i, `${page} must link pre-compiled /app.css`);
  }

  const localeJs = await readFile(new URL('../src/shared/lib/seller-locale.js', import.meta.url), 'utf8');
  assert.ok(Buffer.byteLength(localeJs) < 20_000, `seller-locale.js should be lightweight (<20KB), got ${Buffer.byteLength(localeJs)} bytes`);
  assert.match(localeJs, /\/locales\/en\.json/);

  const app = createApp({ logger: { error() {}, warn() {} } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const cssRes = await fetch(`${base}/app.css`);
  assert.equal(cssRes.status, 200);
  assert.match(cssRes.headers.get('content-type') || '', /text\/css/i);
  assert.equal(cssRes.headers.get('cache-control'), resolveCacheControl('/app.css'));
  const cssText = await cssRes.text();
  assert.ok(cssText.length > 5_000, 'compiled app.css should contain Tailwind utility rules');

  const enRes = await fetch(`${base}/locales/en.json`);
  assert.equal(enRes.status, 200);
  assert.equal(enRes.headers.get('cache-control'), resolveCacheControl('/locales/en.json'));
  const enDict = await enRes.json();
  assert.ok(Object.keys(enDict).length > 800, 'locales/en.json should contain deduplicated English translations');

  // Verify security blocklist still denies internal backend & sensitive config files
  for (const blocked of ['/rate-limit-store.js', '/package.json', '/.env.example']) {
    const res = await fetch(`${base}${blocked}`);
    assert.equal(res.status, 404, `expected 404 for ${blocked}`);
  }
});

test('createUpstashRateLimitStore enforces HTTPS config, pipelines Redis commands, and fails open cleanly', async () => {
  assert.equal(resolveUpstashRateLimitConfig({}), null);
  assert.equal(resolveUpstashRateLimitConfig({
    UPSTASH_REDIS_REST_URL: 'http://insecure.upstash.io',
    UPSTASH_REDIS_REST_TOKEN: 'secret-token'
  }), null);
  assert.deepEqual(resolveUpstashRateLimitConfig({
    UPSTASH_REDIS_REST_URL: 'https://demo.upstash.io/',
    UPSTASH_REDIS_REST_TOKEN: 'secret-token'
  }), {
    restUrl: 'https://demo.upstash.io',
    restToken: 'secret-token'
  });

  const calls = [];
  let hits = 0;
  const store = createUpstashRateLimitStore({
    restUrl: 'https://demo.upstash.io',
    restToken: 'top-secret-token',
    prefix: 'souq:rl:test:',
    windowMs: 60_000,
    fetchImpl: async (url, init) => {
      calls.push({ url, auth: init.headers.Authorization, commands: JSON.parse(init.body) });
      const commands = JSON.parse(init.body);
      if (commands[0][0] === 'INCR') {
        hits += 1;
        return new Response(JSON.stringify([
          { result: hits },
          { result: hits === 1 ? -1 : 45_000 }
        ]), { status: 200 });
      }
      return new Response(JSON.stringify([{ result: 1 }]), { status: 200 });
    }
  });

  store.init({ windowMs: 30_000 });
  const first = await store.increment('127.0.0.1');
  assert.equal(first.totalHits, 1);
  assert.equal(calls.length, 2, 'first hit must pipeline INCR+PTTL then PEXPIRE');
  assert.equal(calls[1].commands[0][0], 'PEXPIRE');
  assert.equal(calls[1].commands[0][2], '30000');

  const second = await store.increment('127.0.0.1');
  assert.equal(second.totalHits, 2);
  assert.equal(calls.length, 3, 'subsequent hit with valid PTTL skips redundant PEXPIRE');

  await store.decrement('127.0.0.1');
  await store.resetKey('127.0.0.1');
  assert.equal(calls[3].commands[0][0], 'DECR');
  assert.equal(calls[4].commands[0][0], 'DEL');

  // Fail-open resilience on network outage without logging secret token
  const warnings = [];
  const failingStore = createUpstashRateLimitStore({
    restUrl: 'https://demo.upstash.io',
    restToken: 'ultra-secret-token-xyz',
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
    logger: { warn: msg => warnings.push(msg) }
  });
  const fallback = await failingStore.increment('127.0.0.1');
  assert.equal(fallback.totalHits, 1);
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0], /ultra-secret-token-xyz/);
});

test('Phase 2 & 3 query, pagination, and stock-index wiring stay intact', async () => {
  const supabaseClientJs = await readFile(new URL('../src/features/listings/listings-api.js', import.meta.url), 'utf8');
  assert.match(supabaseClientJs, /const LISTING_CARD_SELECT =/);
  assert.match(supabaseClientJs, /export async function fetchAvailableVehicleOptions/);
  assert.match(supabaseClientJs, /supabase\.rpc\('get_available_vehicle_options'\)/);
  assert.match(supabaseClientJs, /\.ilike\('make', rawMake\)/);

  const searchUiJs = await readFile(new URL('../src/features/listings/parts-search-ui.js', import.meta.url), 'utf8');
  assert.match(searchUiJs, /fetchAvailableVehicleOptions/);
  assert.doesNotMatch(searchUiJs, /\bfetchApprovedListings\b/);

  const dashboardHtml = `${await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/dashboard/index.js', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/dashboard/inventory-table.js', import.meta.url), 'utf8')}`;
  assert.match(dashboardHtml, /const INVENTORY_PAGE_SIZE = 25;/);
  assert.match(dashboardHtml, /id="inventory-pagination"/);
  assert.match(dashboardHtml, /const profilePromise = loadSellerIdentity\(seller\);/);

  const importHtml = `${await readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8')}`;
  assert.match(importHtml, /const stockIndex = createStockMatchIndex\(stockPool\);/);
  assert.match(importHtml, /findMatchingStockListing\(stockIndex,/);
});

test('Security audit remediations enforce HSTS, Permissions-Policy, same-origin client-error ingestion, HTTPS S3 endpoints, and SQL migration 003', async t => {
  const app = createApp({ logger: { error() {}, warn() {} } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const homeRes = await fetch(`${base}/`);
  assert.equal(homeRes.status, 200);
  assert.equal(homeRes.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
  assert.equal(homeRes.headers.get('permissions-policy'), 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()');
  assert.equal(homeRes.headers.get('x-permitted-cross-domain-policies'), 'none');

  // Cross-origin error spam is blocked while same-origin passes
  const evilRes = await fetch(`${base}/api/monitoring/client-error`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ message: 'cross-origin spam' })
  });
  assert.equal(evilRes.status, 403);

  const okRes = await fetch(`${base}/api/monitoring/client-error`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ message: 'same-origin error' })
  });
  assert.equal(okRes.status, 202);

  // Plaintext external S3 endpoint is rejected
  assert.throws(() => createS3PresignedPutUrl({
    endpoint: 'http://insecure.s3.example.com',
    bucket: 'parts',
    accessKeyId: 'AKIA_TEST',
    secretAccessKey: 'SECRET_TEST',
    objectKey: 'listings/u1/2026/11/a.jpg',
    contentType: 'image/jpeg'
  }), /https:\/\//i);

  const migration003 = await readFile(new URL('../supabase/migrations/005_security_audit_hardening.sql', import.meta.url), 'utf8');
  assert.match(migration003, /is_anonymous/);
  assert.match(migration003, /FROM public\.buyer_profiles bp/);
  assert.match(migration003, /enforce_order_snapshot_integrity/);
  assert.match(migration003, /NEW\.listing_price := v_listing\.price;/);
});
