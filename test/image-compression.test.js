import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  IMAGE_COMPRESS_DEFAULTS,
  compressImage,
  imageExtensionForType,
  normalizeCompressOptions,
  pickEncodedCandidate,
  planImageCompression,
  qualityLadder,
  scaledDimensions
} from '../src/shared/lib/image-compress.js';

const KB = 1024;

test('defaults are 1600px, <400KB, q0.8, WebP then JPEG', () => {
  assert.equal(IMAGE_COMPRESS_DEFAULTS.maxDimension, 1600);
  assert.equal(IMAGE_COMPRESS_DEFAULTS.targetBytes, 400 * KB);
  assert.equal(IMAGE_COMPRESS_DEFAULTS.quality, 0.8);
  assert.deepEqual([...IMAGE_COMPRESS_DEFAULTS.mimeTypes], ['image/webp', 'image/jpeg']);
});

test('scaledDimensions fits the longest side and never upscales', () => {
  assert.deepEqual(scaledDimensions(4032, 3024, 1600), { width: 1600, height: 1200, scale: 1600 / 4032 });
  assert.deepEqual(scaledDimensions(3024, 4032, 1600).width, 1200);
  assert.deepEqual(scaledDimensions(3024, 4032, 1600).height, 1600);
  const small = scaledDimensions(800, 600, 1600);
  assert.equal(small.width, 800);
  assert.equal(small.height, 600);
  assert.equal(small.scale, 1);
  // Degenerate input stays a valid 1px+ canvas size.
  assert.ok(scaledDimensions(0, 0, 1600).width >= 1);
  assert.ok(scaledDimensions(undefined, NaN, undefined).height >= 1);
});

test('planImageCompression skips already-small files in an acceptable format', () => {
  const small = planImageCompression({ width: 1200, height: 900, sizeBytes: 300 * KB, type: 'image/jpeg' });
  assert.equal(small.action, 'skip');
  assert.equal(small.reason, 'already-small');

  const smallWebp = planImageCompression({ width: 1600, height: 1600, sizeBytes: 400 * KB, type: 'image/webp' });
  assert.equal(smallWebp.action, 'skip');
});

test('planImageCompression compresses oversized, over-dimension, or wrong-format files', () => {
  // Big file even at sane dimensions.
  assert.equal(
    planImageCompression({ width: 1200, height: 900, sizeBytes: 900 * KB, type: 'image/jpeg' }).action,
    'compress'
  );
  // Small bytes but huge dimensions still get resized.
  const huge = planImageCompression({ width: 6000, height: 4000, sizeBytes: 300 * KB, type: 'image/jpeg' });
  assert.equal(huge.action, 'compress');
  assert.equal(huge.width, 1600);
  assert.equal(huge.height, 1067);
  // PNG is not an acceptable output format by default: re-encode to WebP/JPEG.
  assert.equal(
    planImageCompression({ width: 800, height: 600, sizeBytes: 100 * KB, type: 'image/png' }).action,
    'compress'
  );
  // HEIC must be converted for buyer browsers.
  assert.equal(
    planImageCompression({ width: 4032, height: 3024, sizeBytes: 2 * 1024 * KB, type: 'image/heic' }).action,
    'compress'
  );
});

test('planImageCompression preserves GIFs for uploads but flattens for strict payloads', () => {
  const gif = { width: 480, height: 480, sizeBytes: 900 * KB, type: 'image/gif' };
  assert.equal(planImageCompression(gif).reason, 'animated-gif');
  assert.equal(planImageCompression(gif, { encodeGif: true }).action, 'compress');
  assert.equal(
    planImageCompression({ width: 10, height: 10, sizeBytes: 10, type: 'application/pdf' }).reason,
    'unsupported-type'
  );
});

test('strict WebP budget (AI/batch) only skips small WebP, not small JPEG', () => {
  const strict = { maxDimension: 1280, targetBytes: 250 * KB, mimeTypes: ['image/webp'], encodeGif: true };
  assert.equal(
    planImageCompression({ width: 1000, height: 800, sizeBytes: 200 * KB, type: 'image/webp' }, strict).action,
    'skip'
  );
  assert.equal(
    planImageCompression({ width: 1000, height: 800, sizeBytes: 200 * KB, type: 'image/jpeg' }, strict).action,
    'compress'
  );
});

test('normalizeCompressOptions clamps junk input to safe defaults', () => {
  const opts = normalizeCompressOptions({ maxDimension: 5, targetBytes: 1, quality: 9, mimeTypes: ['image/png', 'text/html'] });
  assert.equal(opts.maxDimension, 1600);
  assert.equal(opts.targetBytes, 400 * KB);
  assert.equal(opts.quality, 0.95);
  assert.deepEqual(opts.mimeTypes, ['image/webp', 'image/jpeg']);
  assert.equal(opts.encodeGif, false);
  const custom = normalizeCompressOptions({ maxDimension: 1280, targetBytes: 250 * KB, quality: 0.7, mimeTypes: ['image/webp'] });
  assert.equal(custom.maxDimension, 1280);
  assert.equal(custom.targetBytes, 250 * KB);
  assert.deepEqual(custom.mimeTypes, ['image/webp']);
});

test('qualityLadder steps down from the requested quality', () => {
  assert.deepEqual(qualityLadder(0.8), [0.8, 0.72, 0.64, 0.56, 0.48]);
  assert.deepEqual(qualityLadder(0.5), [0.5]);
  assert.ok(qualityLadder(undefined)[0] === 0.8);
});

test('pickEncodedCandidate prefers in-budget, then genuinely smaller, else original', () => {
  const candidate = size => ({ blob: { size, type: 'image/webp' }, width: 1600, height: 1200 });
  // First in-budget candidate wins even if a later one is smaller (quality).
  assert.equal(
    pickEncodedCandidate([candidate(380 * KB), candidate(200 * KB)], { targetBytes: 400 * KB, originalSize: 3 * 1024 * KB, originalType: 'image/jpeg' }).blob.size,
    380 * KB
  );
  // Over budget but smaller than the original still wins.
  assert.equal(
    pickEncodedCandidate([candidate(600 * KB), candidate(500 * KB)], { targetBytes: 400 * KB, originalSize: 3 * 1024 * KB, originalType: 'image/jpeg' }).blob.size,
    500 * KB
  );
  // Over budget and no smaller than a web-safe original: keep the original.
  assert.equal(
    pickEncodedCandidate([candidate(500 * KB)], { targetBytes: 400 * KB, originalSize: 450 * KB, originalType: 'image/jpeg' }),
    null
  );
  // HEIC originals are not web-displayable: any encoded copy wins.
  assert.equal(
    pickEncodedCandidate([candidate(500 * KB)], { targetBytes: 400 * KB, originalSize: 450 * KB, originalType: 'image/heic' }).blob.size,
    500 * KB
  );
  assert.equal(pickEncodedCandidate([], { targetBytes: 400 * KB, originalSize: 1, originalType: 'image/jpeg' }), null);
  assert.equal(pickEncodedCandidate([{ blob: { size: 0 } }], {}), null);
});

test('imageExtensionForType maps upload content types', () => {
  assert.equal(imageExtensionForType('image/webp'), 'webp');
  assert.equal(imageExtensionForType('image/jpeg'), 'jpg');
  assert.equal(imageExtensionForType('image/png'), 'png');
  assert.equal(imageExtensionForType('image/gif'), 'gif');
  assert.equal(imageExtensionForType(''), 'jpg');
});

test('compressImage never rejects and falls back to the original without a browser', async () => {
  const file = new File([new Uint8Array(2048)], 'part.jpg', { type: 'image/jpeg' });
  const result = await compressImage(file);
  assert.equal(result.blob, file);
  assert.equal(result.compressed, false);
  assert.equal(result.contentType, 'image/jpeg');
  assert.equal(result.originalSize, 2048);

  const gif = new File([new Uint8Array(64)], 'part.gif', { type: 'image/gif' });
  const gifResult = await compressImage(gif);
  assert.equal(gifResult.blob, gif);
  assert.equal(gifResult.skipped, true);
  assert.equal(gifResult.reason, 'animated-gif');

  const notImage = new File(['hello'], 'note.txt', { type: 'text/plain' });
  assert.equal((await compressImage(notImage)).reason, 'unsupported-type');
  assert.equal((await compressImage(null)).reason, 'invalid-file');
  assert.equal((await compressImage(new File([], 'empty.jpg', { type: 'image/jpeg' }))).reason, 'invalid-file');
});

test('upload paths are wired to the shared helper and SW cache is bumped', async () => {
  const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
  const [supabaseClient, orderCaptureHtml, orderCaptureJs, dashboardHtml, dashboardJs, bulkPageHtml, bulkPageJs, prefill, camera, mediaStorage, server, sw] = await Promise.all([
    Promise.all([read('src/features/listings/listings-api.js'), read('src/features/seller/seller-api.js')]).then(parts => parts.join('\n')),
    read('order_capture/code.html'),
    read('src/features/orders/order-capture.page.js'),
    read('seller_dashboard/code.html'),
    read('src/features/seller/dashboard/visual-proof-dialog.js'),
    read('seller_bulk_photo/code.html'),
    read('src/features/seller/seller-bulk-photo.page.js'),
    read('src/features/seller/photo-prefill.js'),
    read('src/shared/ui/camera-capture.js'),
    read('src/shared/lib/media-storage.js'),
    read('server.js'),
    read('sw.js')
  ]);
  const orderCapture = `${orderCaptureHtml}\n${orderCaptureJs}`;
  const dashboard = `${dashboardHtml}\n${dashboardJs}`;
  const bulkPage = `${bulkPageHtml}\n${bulkPageJs}`;

  // Creation wizard / dashboard inventory / admin / import all upload via
  // uploadListingPhoto, which now uses the shared helper (no 960px JPEG path).
  assert.match(supabaseClient, /from '\.\.\/\.\.\/shared\/lib\/image-compress\.js'/);
  assert.match(supabaseClient, /await compressImage\(file\)/);
  assert.doesNotMatch(supabaseClient, /compressImageFile|maxDim = 960/);
  // Inline fallback re-encodes tighter instead of blowing the listing budget.
  assert.match(supabaseClient, /inline-fallback[\s\S]*MAX_IMAGE_DATA_URL_LENGTH/);

  // Order-capture worker photos + seller visual-proof photos.
  assert.match(orderCapture, /from '\/src\/shared\/lib\/image-compress\.js'/);
  assert.match(orderCapture, /await compressImage\(file\)/);
  assert.doesNotMatch(orderCapture, /compressPhotoForWorker/);
  assert.match(dashboard, /from '\/src\/shared\/lib\/image-compress\.js'/);
  assert.match(dashboard, /await compressImage\(file\)/);
  assert.doesNotMatch(dashboard, /compressSellerOrderPhoto/);

  // AI prefill (bulk + creation + buyer) keeps the strict <=250KB WebP budget.
  assert.match(prefill, /compressImage\(file, \{[\s\S]*?targetBytes: MAX_ANALYSIS_BYTES/);
  assert.match(bulkPage, /photoAnalysisPayload/);

  // Live-camera snaps are capped at capture time (bulk page snap loop).
  assert.match(camera, /scaledDimensions\(videoEl\.videoWidth/);
  assert.match(bulkPage, /scaledDimensions\(video\.videoWidth, video\.videoHeight, 1280\)/);

  // Cloudinary filename extension follows the actual content type.
  assert.match(mediaStorage, /imageExtensionForType\(contentType\)/);

  // Module is served, no-cached, precached, and the SW cache version moved.
  const staticAssets = await readFile(new URL('../src/shared/server/static-assets.js', import.meta.url), 'utf8');
  assert.match(staticAssets, /route:\s*'\/src\/shared\/lib\/image-compress\.js'[\s\S]*?noCache:\s*true/);
  assert.match(server, /for \(const mod of SRC_CLIENT_MODULES\)/);
  assert.match(sw, /seller-app-shell-v182/);
  assert.match(sw, /'\/src\/shared\/lib\/image-compress\.js'/);
});
