import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createApp } from '../server.js';
import { planPhotoPrefill, buildBuyerPartDescription } from '../src/features/seller/photo-prefill.js';
import { normalizePhotoPrefillResult, analyzePartPhoto } from '../src/features/seller/server/gemini-photo-prefill-server.js';
import { PRODUCT_CATEGORIES } from '../src/shared/lib/product-categories.js';

const image = () => ({ mimeType: 'image/webp', data: Buffer.from('RIFF0000WEBP').toString('base64') });
const [someCategory, someParts] = Object.entries(PRODUCT_CATEGORIES).find(([, parts]) => parts.length > 0);

test('taxonomy mapping: unmapped category/subcategory dropped, valid kept', () => {
  const bad = normalizePhotoPrefillResult({
    partName: 'فانوس', category: 'تصنيف وهمي', subcategory: 'قطعة وهمية',
    confidence: 'high', confidences: { make: 'low' }, make: 'هيونداي', model: 'النترا'
  });
  assert.equal(bad.category, '');
  assert.equal(bad.subcategory, '');
  assert.equal(bad.make, '', 'low-confidence make dropped');
  const good = normalizePhotoPrefillResult({
    partName: 'قطعة', category: someCategory, subcategory: someParts[0],
    confidence: 'high', confidences: { make: 'high', model: 'high' }, make: 'هيونداي', model: 'النترا'
  });
  assert.equal(good.category, someCategory);
  assert.equal(good.subcategory, someParts[0]);
  assert.equal(good.make, 'هيونداي');
  assert.throws(() => normalizePhotoPrefillResult(null), /تعذر/);
  assert.throws(() => normalizePhotoPrefillResult('nope'), /تعذر/);
});

test('analyzePartPhoto parses mocked Gemini JSON and rejects malformed output', async () => {
  const aiClient = {
    models: {
      generateContent: async () => ({
        text: JSON.stringify({
          partName: 'كباس تكييف', category: someCategory, subcategory: someParts[0],
          confidence: 'medium', confidences: { partName: 'high' }
        })
      })
    }
  };
  const result = await analyzePartPhoto({ image: image(), aiClient });
  assert.equal(result.partName, 'كباس تكييف');
  assert.equal(result.confidences.partName, 'high');
  const broken = { models: { generateContent: async () => ({ text: 'not json' }) } };
  await assert.rejects(() => analyzePartPhoto({ image: image(), aiClient: broken }), /تعذر/);
  await assert.rejects(
    () => analyzePartPhoto({ image: image(), env: {} }),
    err => err.code === 'GEMINI_NOT_CONFIGURED'
  );
});

test('prefill plan never overwrites user input; low confidence goes to review', () => {
  const suggestion = {
    partName: 'فانوس أمامي', category: someCategory, subcategory: someParts[0],
    position: 'front_left', conditionGrade: 'good', make: 'هيونداي', model: 'النترا',
    confidence: 'high',
    confidences: { partName: 'high', category: 'high', subcategory: 'high', position: 'low', conditionGrade: 'medium', make: 'medium', model: 'high' }
  };
  const fresh = planPhotoPrefill({}, suggestion);
  assert.equal(fresh.apply.partName, 'فانوس أمامي');
  assert.equal(fresh.apply.category, someCategory);
  assert.equal(fresh.apply.position, undefined, 'low-confidence position not applied');
  assert.ok(fresh.review.includes('position'));
  assert.equal(fresh.apply.make, undefined, 'make requires high confidence');
  assert.ok(fresh.review.includes('make'));

  const manual = planPhotoPrefill(
    { partName: 'اسم كتبه التاجر', category: 'يدوي', subcategory: 'يدوي', make: 'كيا' },
    suggestion
  );
  assert.equal(manual.apply.partName, undefined, 'manual part name kept');
  assert.equal(manual.apply.category, undefined, 'manual category kept');
  assert.equal(manual.apply.make, undefined, 'manual make kept');
});

test('buyer description composed from suggestion only', () => {
  const text = buildBuyerPartDescription({
    partName: 'دينامو', category: someCategory, subcategory: someParts[0], position: 'front'
  });
  assert.match(text, /القطعة: دينامو/);
  assert.match(text, new RegExp(someCategory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(buildBuyerPartDescription({}), '');
});

test('buyer endpoint guest quota + seller endpoint auth/quota, Gemini mocked', async () => {
  const sellers = { 'seller-1': { id: 'seller-1', is_suspended: false } };
  let calls = 0;
  const app = createApp({
    rateLimitOverrides: { buyerPhotoMax: 2, sellerScanMax: 1 },
    verifyIdToken: async token => ({ uid: token, isAnonymous: false }),
    resolveAdmin: async () => ({ isAdmin: false }),
    getAdminClient: () => ({
      from: () => ({
        select() { return this; },
        eq(_col, val) { this.uid = val; return this; },
        async maybeSingle() { return { data: sellers[this.uid] || null, error: null }; }
      })
    }),
    analyzePhoto: async () => { calls += 1; return { partName: 'دينامو', confidence: 'high', confidences: {} }; },
    logger: { error() {}, warn() {}, info() {} }
  });
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, token) => fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ image: image() })
  });
  try {
    assert.equal((await post('/api/custom-requests/analyze-photo')).status, 200, 'guest buyer allowed');
    assert.equal((await post('/api/custom-requests/analyze-photo')).status, 200);
    const limited = await post('/api/custom-requests/analyze-photo');
    assert.equal(limited.status, 429, 'guest per-IP quota enforced');
    assert.match((await limited.json()).error, /حد تحليل الصور/);
    assert.equal(calls, 2, 'quota blocks before Gemini');

    assert.equal((await post('/api/seller/analyze-photo')).status, 401, 'anonymous seller endpoint rejected');
    assert.equal((await post('/api/seller/analyze-photo', 'buyer-1')).status, 403, 'buyer cannot use seller endpoint');
    assert.equal((await post('/api/seller/analyze-photo', 'seller-1')).status, 200);
    assert.equal((await post('/api/seller/analyze-photo', 'seller-1')).status, 429, 'seller scan quota enforced');
    assert.equal(calls, 3);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('buyer and seller pages wire AI prefill with manual fallback', async () => {
  const home = await readFile(new URL('../home_page/code.html', import.meta.url), 'utf8');
  assert.match(home, /custom-request-photo/);
  assert.match(home, /\/api\/custom-requests\/analyze-photo/);
  assert.match(home, /اقتراح الذكاء الاصطناعي — راجعه/);
  const creation = `${await readFile(new URL('../seller_product_creation/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-creation.page.js', import.meta.url), 'utf8')}`;
  assert.match(creation, /\/api\/seller\/analyze-photo/);
  assert.match(creation, /analyzeFirstPhotoForPrefill/);
  assert.match(creation, /planPhotoPrefill/);
  assert.match(creation, /create-photo-ai-note/);
});
