import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import http from 'node:http';
import {
  BULK_PHOTO_HOURLY_LIMIT,
  MAX_BULK_PHOTOS,
  applyBatchVehicleDefaults,
  applySuggestionToDraft,
  bulkPublishDefaults,
  capBulkPhotos,
  draftFromSuggestion,
  publishStatusForSeller,
  runBulkPhotoQueue,
  validateDraftForPublish
} from '../src/features/seller/bulk-photo-listing.js';
import { BATCH_PHOTO_FALLBACK_MODEL, BATCH_PHOTO_MODEL, validateBatchPhotoImages } from '../src/features/seller/server/gemini-batch-photos-server.js';
import { createApp } from '../server.js';
import { mapListingClientToRow } from '../supabase-client.js';
import { PRODUCT_CATEGORIES, getPartPositionOptions } from '../src/shared/lib/product-categories.js';

const [someCategory, someParts] = Object.entries(PRODUCT_CATEGORIES).find(([, parts]) => parts.length > 0);
const suggestion = {
  partName: 'دينامو هيونداي',
  category: someCategory,
  subcategory: someParts[0],
  position: 'front_left',
  conditionGrade: 'good',
  partType: 'used',
  make: 'هيونداي',
  model: 'النترا',
  confidence: 'high',
  confidences: { partName: 'high', category: 'high', subcategory: 'high', position: 'high', conditionGrade: 'high', partType: 'high', make: 'high', model: 'high' }
};

test('bulk cap is 20 photos', () => {
  const { accepted, dropped } = capBulkPhotos(Array.from({ length: 25 }, (_, i) => i));
  assert.equal(MAX_BULK_PHOTOS, 20);
  assert.equal(accepted.length, 20);
  assert.equal(dropped, 5);
  assert.deepEqual(capBulkPhotos(null), { accepted: [], dropped: 0 });
  // The 20 cap is shared across camera snaps + gallery + drag/drop.
  const pooled = capBulkPhotos(Array.from({ length: 8 }, (_, i) => i), 15);
  assert.equal(pooled.accepted.length, 5);
  assert.equal(pooled.dropped, 3);
  assert.equal(capBulkPhotos([1, 2], 20).accepted.length, 0);
});

test('draft from suggestion is draft-only, prefilled, price unset', () => {
  const draft = draftFromSuggestion(suggestion, { photoUrl: 'https://example.com/p.jpg' });
  assert.equal(draft.status, 'draft');
  assert.equal(draft.isAvailable, false);
  assert.equal(draft.price, null, 'AI never sets a price');
  assert.equal(draft.category, someCategory);
  assert.equal(draft.subcategory, someParts[0]);
  assert.equal(draft.make, 'هيونداي');
  assert.deepEqual(draft.photoUrls, ['https://example.com/p.jpg']);

  const manual = draftFromSuggestion(null, { photoUrl: 'https://example.com/q.jpg' });
  assert.equal(manual.status, 'draft');
  assert.equal(manual.partName, '');
  assert.equal(manual.make, '', 'manual draft invents nothing');

  const lowConfidence = draftFromSuggestion(
    { ...suggestion, confidences: { ...suggestion.confidences, make: 'low', model: 'medium' } },
    {}
  );
  assert.equal(lowConfidence.make, '', 'low-confidence make not prefilled');
  assert.equal(lowConfidence.model, '', 'model requires high confidence');

  // Batch vehicle defaults fill what the suggestion left lacking.
  const withDefaults = draftFromSuggestion(null, {
    vehicleDefaults: { make: 'nissan', model: 'sunny_n17', year: '2015-2022', engineCC: '1600' }
  });
  assert.deepEqual(
    [withDefaults.make, withDefaults.model, withDefaults.year, withDefaults.engineCC],
    ['nissan', 'sunny_n17', '2015-2022', '1600']
  );
  const aiVehicleWins = draftFromSuggestion(suggestion, {
    vehicleDefaults: { make: 'nissan', model: 'sunny_n17', year: '2018', engineCC: '1600' }
  });
  assert.equal(aiVehicleWins.make, 'هيونداي', 'defaults never overwrite a filled make/model');
  assert.equal(aiVehicleWins.year, '2018');
});

test('row mapping keeps drafts as drafts and unavailable; others pending', () => {
  const draftRow = mapListingClientToRow(
    { status: 'draft', isAvailable: true, partName: 'دينامو', make: '', model: '', price: 0 },
    'seller-1'
  );
  assert.equal(draftRow.status, 'draft');
  assert.equal(draftRow.is_available, false, 'draft can never be available');
  assert.equal(draftRow.seller_id, 'seller-1');

  const normalRow = mapListingClientToRow(
    { status: 'approved', partName: 'دينامو', make: 'hyundai', model: 'elantra', price: 100 },
    'seller-1'
  );
  assert.equal(normalRow.status, 'pending', 'client cannot self-approve on create');
});

test('batch vehicle defaults fill only lacking fields, make/model as a pair', () => {
  const defaults = { make: 'nissan', model: 'sunny_n17', year: '2015', engineCC: '1600' };
  const filled = applyBatchVehicleDefaults({ make: '', model: '', year: '', engineCC: null }, defaults);
  assert.equal(filled.changed, true);
  assert.deepEqual(
    [filled.draft.make, filled.draft.model, filled.draft.year, filled.draft.engineCC],
    ['nissan', 'sunny_n17', '2015', '1600']
  );
  const edited = applyBatchVehicleDefaults(
    { make: 'toyota', model: 'corolla', year: '2018', engineCC: '2000' }, defaults
  );
  assert.equal(edited.changed, false, 'seller-edited vehicle is never overwritten');
  const halfFilled = applyBatchVehicleDefaults({ make: 'hyundai', model: '', year: '', engineCC: null }, defaults);
  assert.equal(halfFilled.draft.make, 'hyundai');
  assert.equal(halfFilled.draft.model, '', 'default model is not bolted onto a different make');
  assert.equal(halfFilled.draft.year, '2015', 'year/CC still fill independently');
});

test('publish validation: price optional, strict title/category/vehicle/condition required', () => {
  const complete = {
    partName: 'دينامو', price: 1500, category: someCategory,
    subcategory: someParts[0], make: 'هيونداي', model: 'النترا',
    year: '2015-2022', engineCC: '1600', partType: 'used', conditionGrade: 'good'
  };
  assert.equal(validateDraftForPublish(complete).ok, true);
  assert.equal(validateDraftForPublish({ ...complete, price: '' }).ok, true, 'no price publishes (NULL)');
  assert.equal(validateDraftForPublish({ ...complete, price: null }).ok, true);
  assert.equal(validateDraftForPublish({ ...complete, price: 0 }).ok, true, 'legacy stored 0 = no price');
  for (const [patch, pattern] of [
    [{ price: '0' }, /أكبر من صفر أو سيبه فاضي/],
    [{ price: -5 }, /سعر/],
    [{ partName: '  ' }, /اسم القطعة/],
    [{ category: '' }, /التصنيف/],
    [{ category: 'تصنيف وهمي' }, /التصنيف/],
    [{ subcategory: '' }, /نوع القطعة/],
    [{ make: '' }, /ماركة/],
    [{ model: '' }, /موديل/],
    [{ make: 'ماركة وهمية', model: 'موديل وهمي' }, /معروفين/],
    [{ year: '' }, /سنة الصنع/],
    [{ year: '2030-2015' }, /سنة الصنع/],
    [{ engineCC: '' }, /سعة المحرك/],
    [{ conditionGrade: '' }, /حالة القطعة/],
    [{ partType: 'new', manufacturerCountry: '' }, /بلد التصنيع/],
    [{ partType: '' }, /جديدة ولا مستعملة/],
    [{ confidence: 'low' }, /أكّد/],
    [{ confidence: 'medium', confirmedReview: false }, /أكّد/]
  ]) {
    const result = validateDraftForPublish({ ...complete, ...patch });
    assert.equal(result.ok, false, JSON.stringify(patch));
    assert.match(result.errors.join(' '), pattern);
  }
  assert.equal(publishStatusForSeller(true), 'approved');
  assert.equal(publishStatusForSeller(false), 'pending');
  // Low-confidence drafts publish once the seller confirms the review;
  // high-confidence and storage-loaded drafts need no extra confirm.
  assert.equal(validateDraftForPublish({ ...complete, confidence: 'low', confirmedReview: true }).ok, true);
  assert.equal(validateDraftForPublish({ ...complete, confidence: 'high' }).ok, true);
  assert.equal(
    validateDraftForPublish({ ...complete, partType: 'new', conditionGrade: null, manufacturerCountry: 'اليابان' }).ok,
    true
  );
  // Position is required when the part has one.
  const positioned = Object.entries(PRODUCT_CATEGORIES)
    .flatMap(([category, parts]) => parts.map((part) => [category, part]))
    .find(([category, part]) => getPartPositionOptions(part, category).length > 0);
  const noPosition = validateDraftForPublish({ ...complete, category: positioned[0], subcategory: positioned[1], position: null });
  assert.match(noPosition.errors.join(' '), /جهة القطعة/);
  const withPosition = validateDraftForPublish({
    ...complete, category: positioned[0], subcategory: positioned[1],
    position: getPartPositionOptions(positioned[1], positioned[0])[0].id
  });
  assert.doesNotMatch(withPosition.errors.join(' '), /جهة القطعة/);
});

test('publish defaults come from seller warranty policy + profile', () => {
  const defaults = bulkPublishDefaults({
    profile: { trackInventory: true },
    warrantyPolicy: { defaultWarrantyDays: 7, categoryWarrantyDays: { [someCategory]: 30 } },
    category: someCategory
  });
  assert.equal(defaults.trackInventory, true);
  assert.equal(defaults.warrantyDays, 30, 'category override wins');
  assert.match(defaults.deliveryTerms, /توصيل مؤمّن/);
  assert.match(defaults.returnTerms, /30/);
  const fallback = bulkPublishDefaults({});
  assert.equal(fallback.trackInventory, false);
  assert.equal(fallback.warrantyDays, 14);
});

test('retry merge fills lacking fields, never overwrites seller edits', () => {
  const manual = draftFromSuggestion(null, {});
  const merged = applySuggestionToDraft(manual, suggestion);
  assert.equal(merged.draft.category, someCategory);
  assert.equal(merged.draft.make, 'هيونداي');
  const edited = applySuggestionToDraft(
    { ...manual, partName: 'اسم كتبه التاجر', make: 'كيا', model: 'سيراتو' }, suggestion
  );
  assert.equal(edited.draft.partName, 'اسم كتبه التاجر');
  assert.equal(edited.draft.make, 'كيا');
  assert.equal(edited.draft.model, 'سيراتو');
  assert.deepEqual(applySuggestionToDraft(manual, null).appliedFields, []);
});

test('shared photo-image validation kept after classify removal', () => {
  const image = () => ({ mimeType: 'image/webp', data: Buffer.from('RIFF0000WEBP').toString('base64') });
  assert.equal(validateBatchPhotoImages([image()]).length, 1);
  const maximum = Buffer.alloc(250 * 1024);
  maximum.write('RIFF', 0);
  maximum.write('WEBP', 8);
  assert.equal(validateBatchPhotoImages([{ mimeType: 'image/webp', data: maximum.toString('base64') }]).length, 1);
  assert.throws(() => validateBatchPhotoImages(Array(6).fill(image())), /خمس/);
  assert.throws(() => validateBatchPhotoImages([{ mimeType: 'image/webp', data: Buffer.from('not webp data').toString('base64') }]), /صيغة/);
  assert.throws(() => validateBatchPhotoImages([{ mimeType: 'image/webp', data: Buffer.alloc(250 * 1024 + 1).toString('base64') }]));
  assert.ok(BATCH_PHOTO_MODEL && BATCH_PHOTO_FALLBACK_MODEL, 'model constants kept for single-photo analysis');
});

test('queue: sequential, one AI call per photo, all drafts created', async () => {
  const order = [];
  let active = 0;
  let maxActive = 0;
  const summary = await runBulkPhotoQueue(['a', 'b', 'c'], {
    prepare: async (item) => { order.push(`prepare:${item}`); return `url:${item}`; },
    analyze: async (item) => {
      active += 1; maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      order.push(`analyze:${item}`);
      return suggestion;
    },
    createDraft: async (item, sug, photoUrl) => {
      order.push(`create:${item}`);
      assert.equal(photoUrl, `url:${item}`);
      return draftFromSuggestion(sug, { photoUrl });
    }
  });
  assert.equal(maxActive, 1, 'never parallel AI calls');
  assert.deepEqual(order, [
    'prepare:a', 'analyze:a', 'create:a',
    'prepare:b', 'analyze:b', 'create:b',
    'prepare:c', 'analyze:c', 'create:c'
  ]);
  assert.equal(summary.created.length, 3);
  assert.ok(summary.created.every((d) => d.status === 'draft' && d.isAvailable === false));
  assert.equal(summary.manualCount, 0);
  assert.equal(summary.quotaHit, false);
});

test('queue: quota stops AI, remaining photos become manual drafts', async () => {
  let aiCalls = 0;
  const created = [];
  const summary = await runBulkPhotoQueue(['a', 'b', 'c', 'd'], {
    prepare: async (item) => `url:${item}`,
    analyze: async () => {
      aiCalls += 1;
      if (aiCalls === 2) {
        const err = new Error('وصلت لحد تحليل الصور');
        err.status = 429;
        throw err;
      }
      return suggestion;
    },
    createDraft: async (item, sug) => {
      const draft = draftFromSuggestion(sug, {});
      created.push({ item, manual: !sug, status: draft.status });
      return draft;
    }
  });
  assert.equal(aiCalls, 2, 'no AI calls after quota');
  assert.equal(summary.quotaHit, true);
  assert.match(summary.quotaMessage, /120 صورة في الساعة/);
  assert.equal(BULK_PHOTO_HOURLY_LIMIT, 120);
  assert.match(summary.quotaMessage, /مسودات يدوية/);
  assert.equal(summary.created.length, 4, 'every photo still becomes a draft');
  assert.equal(summary.manualCount, 3);
  assert.deepEqual(created.map((c) => c.manual), [false, true, true, true]);
  assert.ok(created.every((c) => c.status === 'draft'));
});

test('queue: non-quota AI failure degrades one photo; create failure recorded', async () => {
  const summary = await runBulkPhotoQueue(['a', 'b', 'c'], {
    prepare: async () => 'url',
    analyze: async (item) => {
      if (item === 'a') throw new Error('gemini down');
      return suggestion;
    },
    createDraft: async (item, sug) => {
      if (item === 'c') throw new Error('insert failed');
      return draftFromSuggestion(sug, {});
    }
  });
  assert.equal(summary.created.length, 2);
  assert.equal(summary.manualCount, 1);
  assert.equal(summary.failed.length, 1);
  assert.equal(summary.failed[0].index, 2);
});

test('queue: cancel between photos keeps created drafts, skips the rest', async () => {
  let cancelled = false;
  let aiCalls = 0;
  const summary = await runBulkPhotoQueue(['a', 'b', 'c', 'd'], {
    isCancelled: () => cancelled,
    prepare: async () => 'url',
    analyze: async () => { aiCalls += 1; return suggestion; },
    createDraft: async (_item, sug) => {
      cancelled = true; // seller cancels while first photo finishes
      return draftFromSuggestion(sug, {});
    }
  });
  assert.equal(summary.cancelled, true);
  assert.equal(summary.created.length, 1);
  assert.equal(summary.remaining, 3);
  assert.equal(aiCalls, 1, 'no AI spent on cancelled photos');
});

test('ownership: draft writes are scoped by seller + draft status', async () => {
  const client = await readFile(new URL('../src/features/listings/listings-api.js', import.meta.url), 'utf8');
  assert.match(client, /export async function publishDraftListing/);
  assert.match(client, /export async function deleteDraftListing/);
  const guarded = client.match(/\.eq\('seller_id', seller\.uid\)\s*\n\s*\.eq\('status', 'draft'\)/g) || [];
  assert.ok(guarded.length >= 2, 'update + delete both ownership/state scoped');
  assert.match(client, /validateDraftForPublish\(draft\)/, 'publish validates before writing');
  assert.match(client, /if \(!data\) throw new Error\('المسودة مش موجودة أو مش بتاعتك/, 'zero rows is an error');
});

test('migration 035: draft status, no auto-publish, publish completeness', async () => {
  const sql = await readFile(new URL('../supabase/migrations/035_listing_drafts.sql', import.meta.url), 'utf8');
  assert.match(sql, /CHECK \(status IN \('draft', 'pending', 'approved', 'rejected'\)\)/);
  assert.match(sql, /status IN \('draft', 'pending'\)/, 'insert policy allows owner drafts');
  assert.match(sql, /seller_id = \(SELECT auth\.uid\(\)\)/, 'ownership in insert policy');
  assert.match(sql, /IF NEW\.status = 'draft' THEN\s*\n\s*NEW\.is_available := false;/, 'draft forced unavailable');
  assert.match(sql, /Drafts never auto-publish, even for verified sellers/);
  assert.match(sql, /OLD\.status = 'draft' AND NEW\.status IN \('pending', 'approved'\)/);
  assert.match(sql, /coalesce\(NEW\.price, 0\) <= 0/, 'server-side price-required on publish');
  assert.match(sql, /status = 'draft' OR char_length\(btrim\(make\)\) >= 1/, 'empty make only for drafts');
});

test('bulk page: camera, defaults, editable cards, retry, optional price, SW v155', async () => {
  const pageHtml = await readFile(new URL('../seller_bulk_photo/code.html', import.meta.url), 'utf8');
  const pageJs = await readFile(new URL('../src/features/seller/seller-bulk-photo.page.js', import.meta.url), 'utf8');
  const page = `${pageHtml}\n${pageJs}`;
  assert.match(page, /\/api\/seller\/analyze-photo/, 'reuses existing AI endpoint');
  assert.match(page, /source: 'bulk'/, 'bulk draws on its own quota bucket');
  assert.match(page, /runBulkPhotoQueue/);
  assert.match(page, /publishDraftListing/);
  assert.match(page, /deleteDraftListing/);
  assert.match(page, /bulk-publish-selected/);
  assert.match(page, /guardSellerPage/);
  assert.match(page, /seller-locale\.js/);
  assert.doesNotMatch(page, /status: 'approved'|status: "approved"/, 'page never publishes directly');
  // Camera: device capture input + live snap loop alongside gallery/drop.
  assert.match(page, /id="bulk-camera-input"[^>]*capture="environment"/);
  assert.match(page, /getUserMedia\(\{ video: \{ facingMode: \{ ideal: 'environment' \} \}/);
  assert.match(page, /id="bulk-snap-btn"/);
  assert.match(page, /scaledDimensions\(video\.videoWidth, video\.videoHeight, 1280\)/);
  assert.match(page, /capBulkPhotos\(files, pendingFiles\.length\)/, '20 cap shared across sources');
  // Batch vehicle defaults + apply-to-existing.
  assert.match(page, /id="bulk-default-make"/);
  assert.match(page, /id="bulk-default-year"/);
  assert.match(page, /id="bulk-default-cc"/);
  assert.match(page, /bulk-apply-defaults/);
  assert.match(page, /applyBatchVehicleDefaults/);
  assert.match(page, /createVehicleComboboxPair/);
  // Editable year/CC/position/condition/country + low-confidence confirm + retry.
  for (const field of ['year', 'engineCC', 'position', 'partType', 'conditionGrade', 'manufacturerCountry', 'confirmedReview']) {
    assert.match(page, new RegExp(`data-field="${field}"`), `editable ${field}`);
  }
  assert.match(page, /data-action="retry"/);
  assert.match(page, /applySuggestionToDraft/);
  assert.match(page, /bulkPublishDefaults/, 'warranty/delivery/return/track defaults on publish');
  assert.match(page, /fetchSellerWarrantySettings/);
  assert.match(page, /120 صورة في الساعة/);
  // Optional price (PR #70) survives the quick-capture merge: reminder on
  // single + selected publish, empty price input, typed 0 stays a string
  // so validation rejects it instead of coercing to "no price".
  assert.match(page, /confirmMissingPrice\(\[values\]/, 'single publish reminder');
  assert.match(page, /confirmMissingPrice\(missingPriceDrafts/, 'selected publish reminder');
  assert.match(page, /skipPriceReminder: true/, 'no double reminder in batch');
  assert.match(page, /السعر \(جنيه\) — اختياري/);
  assert.match(page, /price: get\('price'\)/, 'raw price string preserved');
  assert.doesNotMatch(page, /لازم تحط سعر أكبر من صفر/);

  const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  const staticAssets = await readFile(new URL('../src/shared/server/static-assets.js', import.meta.url), 'utf8');
  assert.match(server, /'\/seller_bulk_photo', '\/seller_bulk_photo\/', '\/seller\/bulk-photos'/);
  assert.match(staticAssets, /bulk-photo-listing\.js/);
  assert.match(server, /sellerBulkPhotoQuota/);

  const dashboard = `${await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/dashboard/inventory-table.js', import.meta.url), 'utf8')}`;
  assert.match(dashboard, /href="\/seller_bulk_photo"/);
  assert.match(dashboard, /data-status-filter="draft"/);
  assert.match(dashboard, /مسودة — مش منشورة/);

  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /seller-app-shell-v183/);
  assert.match(sw, /\/src\/features\/seller\/bulk-photo-listing\.js/);
  assert.match(sw, /\/src\/features\/seller\/seller-bulk-photo\.page\.js/);
  assert.match(sw, /\/src\/features\/seller\/seller-product-creation\.page\.js/);
  assert.match(sw, /\/src\/features\/seller\/seller-product-import\.page\.js/);
  assert.match(sw, /\/src\/features\/seller\/dashboard\/index\.js/);
  assert.match(sw, /\/src\/features\/seller\/dashboard\/first-steps\.js/);
  assert.match(sw, /\/src\/features\/seller\/dashboard\/manual-order-modal\.js/);
  assert.match(sw, /\/src\/features\/seller\/dashboard\/visual-proof-dialog\.js/);
  assert.match(sw, /\/src\/features\/seller\/dashboard\/orders-tab\.js/);
  assert.match(sw, /\/src\/features\/seller\/dashboard\/inventory-table\.js/);

  const en = JSON.parse(await readFile(new URL('../locales/en.json', import.meta.url), 'utf8'));
  assert.equal(en['إضافة قطع بالصور دفعة واحدة'], 'Bulk add parts from photos');
  assert.equal(en['جرد من ورقة مكتوبة'], 'Inventory from a handwritten sheet');
  assert.ok(en['السعر لازم يكون أكبر من صفر أو سيبه فاضي.']);
  assert.ok(en['السعر (جنيه) — اختياري']);
  assert.ok(en['راجعت بيانات القطعة دي ومتأكد إنها صح']);
  assert.ok(en['إعادة تحليل الصورة']);
});

test('quick capture flow is gone; paper-sheet جرد stays', async () => {
  await assert.rejects(access(new URL('../batch-capture.js', import.meta.url)), 'batch-capture.js deleted');
  const files = {
    dashboard: '../seller_dashboard/code.html',
    dashboardJs: '../src/features/seller/dashboard/index.js',
    dashboardFirstSteps: '../src/features/seller/dashboard/first-steps.js',
    dashboardManualOrder: '../src/features/seller/dashboard/manual-order-modal.js',
    dashboardOrdersTab: '../src/features/seller/dashboard/orders-tab.js',
    dashboardInventoryTable: '../src/features/seller/dashboard/inventory-table.js',
    dashboardVisualProof: '../src/features/seller/dashboard/visual-proof-dialog.js',
    importPage: '../seller_product_import/code.html',
    importPageJs: '../src/features/seller/seller-product-import.page.js',
    creation: '../seller_product_creation/code.html',
    creationJs: '../src/features/seller/seller-product-creation.page.js',
    handwritten: '../src/features/seller/handwritten-sheet-ui.js',
    server: '../server.js'
  };
  for (const [name, path] of Object.entries(files)) {
    const text = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /تصوير سريع/, `${name}: no quick-capture label`);
    assert.doesNotMatch(text, /batch-capture|mountBatchCapture|onOpenBatchCapture/, `${name}: no batch-capture wiring`);
    assert.doesNotMatch(text, /classify-photos/, `${name}: no classify endpoint`);
    assert.doesNotMatch(text, /جرد وإضافة/, `${name}: no old combined label`);
  }
  const handwritten = await readFile(new URL('../src/features/seller/handwritten-sheet-ui.js', import.meta.url), 'utf8');
  assert.match(handwritten, /title: 'جرد من ورقة مكتوبة'/);
  assert.match(handwritten, /data-hws-save-sales-order/, 'sales-order scanning intact');
  const dashboard = await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8');
  assert.match(dashboard, /id="menu-scan-inventory-btn"[\s\S]*?جرد من ورقة مكتوبة/);
  assert.doesNotMatch(dashboard, /id="open-batch-capture"/);
});

test('quota buckets: handwritten 30, creation 30, bulk 120 — all separate', async () => {
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const image = { mimeType: 'image/webp', data: Buffer.from('RIFF0000WEBP').toString('base64') };
  let analyzeCalls = 0;
  let scanCalls = 0;
  const app = createApp({
    // Scaled-down buckets: scan/creation 1, bulk 2 (defaults are 30/30/120).
    rateLimitOverrides: { sellerScanMax: 1, sellerBulkPhotoMax: 2 },
    verifyIdToken: async token => ({ uid: token, isAnonymous: false }),
    resolveAdmin: async () => ({ isAdmin: false }),
    getAdminClient: () => ({
      from: () => ({
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { return { data: { id: 'seller-1', is_suspended: false }, error: null }; }
      })
    }),
    analyzePhoto: async () => { analyzeCalls += 1; return { partName: 'دينامو', confidence: 'high', confidences: {} }; },
    scanHandwrittenSheet: async () => {
      scanCalls += 1;
      return { order_meta: {}, ignored_headers: [], bundles: [], items: [] };
    },
    logger: { error() {}, warn() {}, info() {} }
  });
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body) => fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base, Authorization: 'Bearer seller-1' },
    body: JSON.stringify(body)
  });
  try {
    // Exhaust the handwritten-sheet bucket first.
    assert.equal((await post('/api/scan-handwritten-sheet', { mode: 'inventory', mimeType: 'image/png', imageBase64: PNG })).status, 200);
    assert.equal((await post('/api/scan-handwritten-sheet', { mode: 'inventory', mimeType: 'image/png', imageBase64: PNG })).status, 429);
    assert.equal(scanCalls, 1);
    // Bulk analysis is unaffected and has the higher allowance.
    assert.equal((await post('/api/seller/analyze-photo', { image, source: 'bulk' })).status, 200);
    assert.equal((await post('/api/seller/analyze-photo', { image, source: 'bulk' })).status, 200);
    const bulkLimited = await post('/api/seller/analyze-photo', { image, source: 'bulk' });
    assert.equal(bulkLimited.status, 429);
    assert.match((await bulkLimited.json()).error, /120 صورة في الساعة/);
    // Creation-wizard analysis keeps its own 30/hour bucket.
    assert.equal((await post('/api/seller/analyze-photo', { image })).status, 200);
    assert.equal((await post('/api/seller/analyze-photo', { image })).status, 429);
    assert.equal(analyzeCalls, 3, 'quotas block before Gemini');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
