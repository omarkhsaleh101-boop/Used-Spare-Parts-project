import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createTimedCache, dedupeInFlight, extractVehicleOptions } from '../src/shared/lib/client-cache.js';
import { resolveCacheControl } from '../server.js';
import { filterParts, getSubcategoryTerms } from '../src/features/listings/parts-search.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return [...map.keys()][index] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    }
  };
}

test('createTimedCache persists across instances via storage, expires on TTL, and respects size limits', () => {
  const storage = createMemoryStorage();
  let currentTime = 1000;
  const cacheA = createTimedCache({
    prefix: 'test_',
    defaultTtlMs: 60_000,
    maxStorageBytes: 200,
    storage,
    now: () => currentTime
  });

  cacheA.set('listings', [{ id: '1', make: 'Toyota' }]);
  assert.deepEqual(cacheA.get('listings'), [{ id: '1', make: 'Toyota' }]);

  // Simulate full-page navigation (new in-memory instance reading same sessionStorage)
  const cacheB = createTimedCache({
    prefix: 'test_',
    defaultTtlMs: 60_000,
    maxStorageBytes: 200,
    storage,
    now: () => currentTime
  });
  assert.deepEqual(cacheB.get('listings'), [{ id: '1', make: 'Toyota' }]);

  // Expire after TTL
  currentTime += 60_001;
  assert.equal(cacheB.get('listings'), null);
  assert.equal(storage.getItem('test_listings'), null);

  // Oversized payload stays in memory without throwing or bloating storage
  const huge = { data: 'x'.repeat(500) };
  cacheA.set('huge', huge, 10_000);
  assert.deepEqual(cacheA.get('huge'), huge);
  assert.equal(storage.getItem('test_huge'), null);
});

test('createTimedCache clearByPrefix removes matching keys from both memory and storage', () => {
  const storage = createMemoryStorage();
  const cache = createTimedCache({ prefix: 'souq_', storage, now: () => 5000 });
  cache.set('seller_profile_u1', { storeName: 'A' }, 60_000);
  cache.set('seller_listings_u1', [{ id: '1' }], 60_000);
  cache.set('approved_listings', [{ id: '2' }], 60_000);

  cache.clearByPrefix('seller_');
  assert.equal(cache.get('seller_profile_u1'), null);
  assert.equal(cache.get('seller_listings_u1'), null);
  assert.deepEqual(cache.get('approved_listings'), [{ id: '2' }]);
});

test('extractVehicleOptions deduplicates make/model/year tuples without bulky fields', () => {
  const options = extractVehicleOptions([
    { id: '1', make: 'Toyota', model: 'Corolla', year: '2016', photoUrls: ['data:image/jpeg;base64,AAA'] },
    { id: '2', make: 'toyota ', model: ' COROLLA', year: '2016', price: 9000 },
    { id: '3', make: 'Kia', model: 'Cerato', year: '2015-2018' },
    { id: '4', make: '', model: '', year: '' }
  ]);
  assert.deepEqual(options, [
    { make: 'Toyota', model: 'Corolla', year: '2016' },
    { make: 'Kia', model: 'Cerato', year: '2015-2018' }
  ]);
});

test('dedupeInFlight coalesces concurrent calls and cleans up after resolution or rejection', async () => {
  const inFlight = new Map();
  let calls = 0;
  const loader = async () => {
    calls += 1;
    await new Promise(resolve => setTimeout(resolve, 10));
    return `result-${calls}`;
  };

  const [a, b] = await Promise.all([
    dedupeInFlight(inFlight, 'k1', loader),
    dedupeInFlight(inFlight, 'k1', loader)
  ]);
  assert.equal(a, 'result-1');
  assert.equal(b, 'result-1');
  assert.equal(calls, 1);
  assert.equal(inFlight.size, 0);

  await assert.rejects(
    dedupeInFlight(inFlight, 'k2', async () => { throw new Error('boom'); }),
    /boom/
  );
  assert.equal(inFlight.size, 0);
});

test('resolveCacheControl assigns tiered HTTP cache policies per asset type', () => {
  assert.equal(resolveCacheControl('/sw.js'), 'no-cache');
  assert.equal(resolveCacheControl('/seller-app-icon.png'), 'public, max-age=31536000, immutable');
  assert.equal(resolveCacheControl('/seller-app-icon.svg'), 'public, max-age=31536000, immutable');
  assert.equal(resolveCacheControl('/app.css?v=156'), 'public, max-age=31536000, immutable');
  assert.equal(resolveCacheControl('/product-categories.js'), 'no-cache');
  assert.equal(resolveCacheControl('/src/shared/lib/product-categories.js'), 'no-cache');
  assert.equal(resolveCacheControl('/src/shared/lib/api-client.js'), 'public, max-age=300, stale-while-revalidate=3600');
  assert.equal(resolveCacheControl('/api-client.js'), 'no-cache');
  assert.equal(resolveCacheControl('/app.css'), 'no-cache');
  assert.equal(resolveCacheControl('/seller-app.webmanifest'), 'public, max-age=3600, stale-while-revalidate=86400');
  assert.equal(resolveCacheControl('/sample_spare_parts_import.csv'), 'public, max-age=3600, stale-while-revalidate=86400');
  assert.equal(resolveCacheControl('/src/features/listings/parts-search.js'), 'public, max-age=300, stale-while-revalidate=3600');
  assert.equal(resolveCacheControl('/src/shared/lib/client-cache.js'), 'public, max-age=300, stale-while-revalidate=3600');
  assert.equal(resolveCacheControl('/'), 'public, max-age=0, must-revalidate');
  assert.equal(resolveCacheControl('/listing_page'), 'public, max-age=0, must-revalidate');
});

test('parts-search memoizes static subcategory terms without altering results', () => {
  const first = getSubcategoryTerms('حساس ضغط الهواء (MAP)');
  const second = getSubcategoryTerms('حساس ضغط الهواء (MAP)');
  assert.strictEqual(first, second);

  const sample = [{ id: '1', partName: 'كمبروسر تكييف', make: 'Kia', model: 'Cerato', year: '2016' }];
  assert.deepEqual(filterParts(sample, { category: 'تكييف' }).map(x => x.id), ['1']);
  assert.deepEqual(filterParts(sample, { category: 'تكييف' }).map(x => x.id), ['1']);
});

test('sw.js and server.js keep sw.js uncached and cache static catalog assets', async () => {
  const swJs = await readFile(new URL('../sw.js', import.meta.url), 'utf8');

  assert.match(swJs, /\/product-categories\.js/);
  assert.match(swJs, /STATIC_CACHE_PATHS/);
  assert.equal(resolveCacheControl('/sw.js'), 'no-cache');
  assert.equal(resolveCacheControl('/src/features/orders/order-pagination.js'), 'public, max-age=300, stale-while-revalidate=3600');
});
