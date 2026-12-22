import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CSV_FILE_BYTES,
  MAX_CSV_IMPORT_ROWS,
  MAX_IMAGE_FILE_BYTES,
  MAX_LISTING_PAYLOAD_BYTES,
  MAX_PHOTOS_PER_LISTING,
  MAX_TOTAL_PHOTOS_DATA_URL_LENGTH,
  assertCsvTextSize,
  assertListingPayloadSize,
  createClientRateLimiter,
  validateCsvFile,
  validateImageFile,
  validateListingPhotos
} from '../src/shared/lib/limits-and-guards.js';
import { parseCsv, parseImportRows } from '../src/features/seller/csv-import.js';
import { createApp } from '../server.js';

async function startTestServer(appInstance, t) {
  const server = appInstance.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('validateImageFile enforces 5 MB max size and safe raster image types', () => {
  assert.deepEqual(
    validateImageFile({ name: 'part.jpg', type: 'image/jpeg', size: 1024 * 500 }),
    { valid: true }
  );
  assert.deepEqual(
    validateImageFile({ name: 'part.webp', type: 'image/webp', size: MAX_IMAGE_FILE_BYTES }),
    { valid: true }
  );
  assert.deepEqual(
    validateImageFile({ name: 'camera-photo.heic', type: '', size: 2 * 1024 * 1024 }),
    { valid: true }
  );

  // Over 5 MB must be rejected before bitmap decode
  assert.throws(
    () => validateImageFile({ name: 'huge.jpg', type: 'image/jpeg', size: MAX_IMAGE_FILE_BYTES + 1 }),
    /5 ميجابايت/
  );

  // Empty file rejected
  assert.throws(
    () => validateImageFile({ name: 'empty.png', type: 'image/png', size: 0 }),
    /فارغ/
  );

  // SVG and non-image files rejected
  assert.throws(
    () => validateImageFile({ name: 'vector.svg', type: 'image/svg+xml', size: 1024 }),
    /صيغة الصورة غير مدعومة/
  );
  assert.throws(
    () => validateImageFile({ name: 'doc.pdf', type: 'application/pdf', size: 2048 }),
    /صيغة الصورة غير مدعومة/
  );
});

test('validateListingPhotos and assertListingPayloadSize cap photo count and total listing payload size', () => {
  const smallDataUrl = 'data:image/jpeg;base64,' + 'A'.repeat(100_000);
  const validPhotos = Array.from({ length: MAX_PHOTOS_PER_LISTING }, () => smallDataUrl);
  const res = validateListingPhotos(validPhotos);
  assert.equal(res.valid, true);
  assert.equal(res.count, MAX_PHOTOS_PER_LISTING);

  // Too many photos (> 5)
  assert.throws(
    () => validateListingPhotos([...validPhotos, smallDataUrl]),
    /5 صور/
  );

  // Cumulative inline data URL payload exceeds 750 KB budget
  const largeDataUrl = 'data:image/jpeg;base64,' + 'B'.repeat(260_000);
  assert.throws(
    () => validateListingPhotos([largeDataUrl, largeDataUrl, largeDataUrl]),
    /إجمالي حجم الصور/
  );
  assert.ok(largeDataUrl.length * 3 > MAX_TOTAL_PHOTOS_DATA_URL_LENGTH);

  // Total JSON payload exceeding 900 KB is rejected before Supabase write
  assert.throws(
    () => assertListingPayloadSize({
      partName: 'قطعة اختبار',
      description: 'X'.repeat(MAX_LISTING_PAYLOAD_BYTES + 100)
    }),
    /حجم بيانات الإعلان/
  );
});

test('CSV file size (2 MB) and row count (500 rows) limits prevent browser memory exhaustion', () => {
  assert.deepEqual(
    validateCsvFile({ name: 'parts.csv', type: 'text/csv', size: 1024 }),
    { valid: true }
  );
  assert.throws(
    () => validateCsvFile({ name: 'huge.csv', type: 'text/csv', size: MAX_CSV_FILE_BYTES + 1 }),
    /2 ميجابايت/
  );
  assert.throws(
    () => validateCsvFile({ name: 'script.exe', type: 'application/octet-stream', size: 100 }),
    /CSV/
  );

  // Raw CSV text > 2 MB rejected by parseCsv
  const oversizedText = 'partName,make,model,year\n' + 'a'.repeat(MAX_CSV_FILE_BYTES + 10);
  assert.throws(() => assertCsvTextSize(oversizedText), /2 ميجابايت/);
  assert.throws(() => parseCsv(oversizedText), /2 ميجابايت/);

  // CSV with more than 500 rows rejected by parseImportRows
  const header = 'partName,make,model,year';
  const rows = Array.from({ length: MAX_CSV_IMPORT_ROWS + 1 }, (_, i) => `Part ${i},toyota,corolla,2018`);
  assert.throws(
    () => parseImportRows([header, ...rows].join('\n')),
    /500 صف/
  );
});

test('createClientRateLimiter enforces sliding-window limits and resets after window expires', () => {
  let clock = 1_000_000;
  const limiter = createClientRateLimiter({ maxAttempts: 3, windowMs: 10_000, now: () => clock });

  assert.equal(limiter.check('auth:login').allowed, true);
  assert.equal(limiter.check('auth:login').allowed, true);
  assert.equal(limiter.check('auth:login').allowed, true);

  const blocked = limiter.check('auth:login');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterMs > 0);

  assert.throws(
    () => limiter.consumeOrThrow('auth:login'),
    err => err.code === 'client/rate-limited' && err.retryAfterSeconds >= 1
  );

  // Separate action key is unaffected
  assert.equal(limiter.check('listing:create').allowed, true);

  // Advance clock past window -> allowed again
  clock += 10_001;
  assert.equal(limiter.check('auth:login').allowed, true);
});

test('Express server enforces 1 MB JSON body limit with HTTP 413 and malformed JSON with HTTP 400', async t => {
  const testApp = createApp();
  const base = await startTestServer(testApp, t);

  // > 1 MB JSON payload returns 413 JSON error
  const oversizedPayload = JSON.stringify({ data: 'x'.repeat(1_150_000) });
  const oversizedRes = await fetch(`${base}/api/listings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: oversizedPayload
  });
  assert.equal(oversizedRes.status, 413);
  const oversizedJson = await oversizedRes.json();
  assert.match(oversizedJson.error, /1 ميجابايت/);

  // Malformed JSON returns 400 JSON error
  const badJsonRes = await fetch(`${base}/api/listings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"broken":'
  });
  assert.equal(badJsonRes.status, 400);
  const badJson = await badJsonRes.json();
  assert.match(badJson.error, /JSON/);

  // Small JSON payload is accepted by the body parser (not 413/400)
  const validRes = await fetch(`${base}/api/listings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ partName: 'فلتر زيت' })
  });
  assert.notEqual(validRes.status, 413);
  assert.notEqual(validRes.status, 400);
});

test('Express server applies tiered rate limiting (auth, search, listing creation) with standard headers and HTTP 429', async t => {
  const testApp = createApp({
    rateLimitOverrides: {
      authMax: 2,
      searchMax: 3,
      listingWriteMax: 2,
      generalMax: 50
    }
  });
  const base = await startTestServer(testApp, t);

  // Auth route (/login): 2 allowed, 3rd returns 429
  const auth1 = await fetch(`${base}/login`);
  assert.equal(auth1.status, 200);
  assert.ok(auth1.headers.get('ratelimit') || auth1.headers.get('ratelimit-policy'), 'expected standard RateLimit header on /login');

  const auth2 = await fetch(`${base}/login`);
  assert.equal(auth2.status, 200);

  const auth3 = await fetch(`${base}/login`);
  assert.equal(auth3.status, 429);
  const auth3Body = await auth3.json();
  assert.match(auth3Body.error, /تجاوز الحد/);

  // Search route (/listing_page): 3 allowed, 4th returns 429
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${base}/listing_page`);
    assert.equal(r.status, 200);
  }
  const search4 = await fetch(`${base}/listing_page`);
  assert.equal(search4.status, 429);

  // Listing creation route (/seller_product_creation): 2 allowed, 3rd returns 429
  assert.equal((await fetch(`${base}/seller_product_creation`)).status, 200);
  assert.equal((await fetch(`${base}/seller_product_creation`)).status, 200);
  const create3 = await fetch(`${base}/seller_product_creation`);
  assert.equal(create3.status, 429);
});
