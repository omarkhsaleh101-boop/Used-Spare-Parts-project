import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  MAX_BULK_PHOTOS,
  capBulkPhotos,
  draftFromSuggestion,
  publishStatusForSeller,
  runBulkPhotoQueue,
  validateDraftForPublish
} from '../src/lib/bulk-photo-listing.js';
import { mapListingClientToRow } from '../supabase-client.js';
import { PRODUCT_CATEGORIES } from '../product-categories.js';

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

test('publish validation: price optional, title/category pair/make/model required', () => {
  const complete = {
    partName: 'دينامو', price: 1500, category: someCategory,
    subcategory: someParts[0], make: 'هيونداي', model: 'النترا'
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
    [{ model: '' }, /موديل/]
  ]) {
    const result = validateDraftForPublish({ ...complete, ...patch });
    assert.equal(result.ok, false, JSON.stringify(patch));
    assert.match(result.errors.join(' '), pattern);
  }
  assert.equal(publishStatusForSeller(true), 'approved');
  assert.equal(publishStatusForSeller(false), 'pending');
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
  assert.match(summary.quotaMessage, /30 صورة في الساعة/);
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
  const client = await readFile(new URL('../supabase-client.js', import.meta.url), 'utf8');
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

test('bulk page + routing + dashboard wiring, SW v153', async () => {
  const page = await readFile(new URL('../seller_bulk_photo/code.html', import.meta.url), 'utf8');
  assert.match(page, /\/api\/seller\/analyze-photo/, 'reuses existing AI endpoint/quota');
  assert.match(page, /runBulkPhotoQueue/);
  assert.match(page, /publishDraftListing/);
  assert.match(page, /deleteDraftListing/);
  assert.match(page, /bulk-publish-selected/);
  assert.match(page, /guardSellerPage/);
  assert.match(page, /seller-locale\.js/);
  assert.doesNotMatch(page, /status: 'approved'|status: "approved"/, 'page never publishes directly');

  const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /'\/seller_bulk_photo', '\/seller_bulk_photo\/', '\/seller\/bulk-photos'/);
  assert.match(server, /bulk-photo-listing\.js/);

  const dashboard = await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8');
  assert.match(dashboard, /href="\/seller_bulk_photo"/);
  assert.match(dashboard, /data-status-filter="draft"/);
  assert.match(dashboard, /مسودة — مش منشورة/);

  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /seller-app-shell-v153/);
  assert.match(sw, /\/src\/lib\/bulk-photo-listing\.js/);

  const en = JSON.parse(await readFile(new URL('../locales/en.json', import.meta.url), 'utf8'));
  assert.equal(en['إضافة قطع بالصور دفعة واحدة'], 'Bulk add parts from photos');
  assert.ok(en['السعر لازم يكون أكبر من صفر أو سيبه فاضي.']);
});
