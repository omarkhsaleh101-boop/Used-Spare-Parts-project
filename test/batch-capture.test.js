import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { applyBatchVehicleDefaults, validateBatchRow } from '../batch-capture.js';
import { BATCH_PHOTO_FALLBACK_MODEL, BATCH_PHOTO_MODEL, classifyBatchPhotos, normalizeBatchPhotoResults, validateBatchPhotoImages } from '../src/lib/gemini-batch-photos-server.js';
import { createApp } from '../server.js';

const image = () => ({ mimeType: 'image/webp', data: Buffer.from('RIFF0000WEBP').toString('base64') });

test('batch vehicle defaults update unedited fields without overwriting per-part changes', () => {
  const row = { make: '', model: '', year: '', engineCC: '', dirty: new Set() };
  applyBatchVehicleDefaults(row, { make: 'nissan', model: 'sunny_n17', year: '2015', engineCC: '1600' });
  assert.deepEqual([row.make, row.model, row.year, row.engineCC], ['nissan', 'sunny_n17', '2015', '1600']);
  row.model = 'custom-model';
  row.year = '2018';
  row.dirty.add('model');
  row.dirty.add('year');
  applyBatchVehicleDefaults(row, { make: 'toyota', model: 'corolla', year: '2020', engineCC: '2000' });
  assert.deepEqual([row.make, row.model, row.year, row.engineCC], ['nissan', 'custom-model', '2018', '2000']);
});

test('batch review validates vehicle, price, CC, position and uncertain suggestions', () => {
  const row = {
    partName: 'نص أمامي كامل', category: 'صاج وأجزاء خارجية', subcategory: 'نص أمامي كامل',
    make: 'nissan', model: 'sunny_n17', year: '2015-2022', engineCC: '',
    position: '', partType: 'used', conditionGrade: 'good', price: '1500', confidence: 'high', state: 'ready'
  };
  assert.deepEqual(validateBatchRow(row), []);
  assert.ok(!validateBatchRow({ ...row, price: '' }).some(error => error.includes('سعر')), 'empty price publishes as NULL');
  assert.ok(validateBatchRow({ ...row, price: '0' }).some(error => error.includes('أكبر من صفر أو سيبه فاضي')));
  assert.ok(validateBatchRow({ ...row, confidence: 'low' }).some(error => error.includes('راجع')));
  assert.deepEqual(validateBatchRow({ ...row, confidence: 'low', confirmed: true }), []);
  assert.ok(validateBatchRow({ ...row, category: 'محرك وفتيس ونقل حركة', subcategory: 'موتور كامل' }).some(error => error.includes('المحرك')));
  assert.ok(validateBatchRow({ ...row, state: 'analyzing' }).some(error => error.includes('تحليل')));
  assert.ok(validateBatchRow({ ...row, year: '2030-2015' }).some(error => error.includes('سنة')));
});

test('AI results retain image indexes, reject bad matches and never invent catalog values', async () => {
  let request;
  const aiClient = { models: { generateContent: async value => {
    request = value;
    return { text: JSON.stringify({ items: [
      { index: 2, partName: 'موتور', category: 'محرك وفتيس ونقل حركة', subcategory: 'موتور كامل', partType: 'used', conditionGrade: 'good', confidence: 'high' },
      { index: 1, partName: 'غير واضح', category: 'fake', subcategory: 'fake', partType: 'other', confidence: 'high' }
    ] }) };
  } } };
  const items = await classifyBatchPhotos({ images: [image(), image()], aiClient, env: {} });
  assert.equal(items[0].partName, 'غير واضح');
  assert.equal(items[0].category, '');
  assert.equal(items[0].partType, '');
  assert.equal(items[1].subcategory, 'موتور كامل');
  assert.equal(request.contents.parts.filter(part => part.inlineData).length, 2);
  assert.equal(request.config.thinkingConfig.thinkingLevel, 'LOW');
  assert.throws(() => normalizeBatchPhotoResults({ items: [{ index: 1 }, { index: 1 }] }, 2), /مطابقة/);
  const maximum = Buffer.alloc(250 * 1024);
  maximum.write('RIFF', 0);
  maximum.write('WEBP', 8);
  assert.equal(validateBatchPhotoImages([{ mimeType: 'image/webp', data: maximum.toString('base64') }]).length, 1);
  assert.throws(() => validateBatchPhotoImages(Array(6).fill(image())), /خمس/);
  assert.throws(() => validateBatchPhotoImages([{ mimeType: 'image/webp', data: Buffer.from('not webp data').toString('base64') }]), /صيغة/);
  assert.throws(() => validateBatchPhotoImages([{ mimeType: 'image/webp', data: Buffer.alloc(250 * 1024 + 1).toString('base64') }]));
});

test('batch analysis retries temporary model unavailability but not other errors', async () => {
  let calls = 0;
  const models = [];
  const aiClient = { models: { generateContent: async ({ model }) => {
    calls += 1;
    models.push(model);
    if (calls < 3) throw Object.assign(new Error('busy'), { statusCode: 503 });
    return { text: JSON.stringify({ items: [{ index: 1 }] }) };
  } } };
  assert.equal((await classifyBatchPhotos({ images: [image()], aiClient })).length, 1);
  assert.equal(calls, 3);
  assert.deepEqual(models, [BATCH_PHOTO_MODEL, BATCH_PHOTO_FALLBACK_MODEL, BATCH_PHOTO_FALLBACK_MODEL]);

  calls = 0;
  aiClient.models.generateContent = async () => { calls += 1; throw Object.assign(new Error('bad request'), { status: 400 }); };
  await assert.rejects(classifyBatchPhotos({ images: [image()], aiClient }), /bad request/);
  assert.equal(calls, 1);
});

test('photo classification API requires an active seller and rejects malformed images', async () => {
  let active = true;
  let calls = 0;
  let failure = null;
  const query = { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: active ? { id: 'seller', is_suspended: false } : null, error: null }; } };
  const app = createApp({
    getAdminClient: () => ({ from: () => query }),
    verifyIdToken: async token => ({ uid: token, isAnonymous: false }),
    resolveAdmin: async () => ({ isAdmin: false }),
    classifyPhotos: async ({ images }) => { calls += 1; if (failure) throw failure; return images.map(() => ({ partName: 'قطعة' })); },
    logger: { error() {}, warn() {}, info() {} }
  });
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/seller/classify-photos`;
  const send = (payload, token = 'seller') => fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(payload)
  });
  try {
    assert.equal((await send({ images: [image()] }, '')).status, 401);
    active = false;
    assert.equal((await send({ images: [image()] })).status, 403);
    active = true;
    assert.equal((await send({ images: [{ mimeType: 'image/webp', data: 'bad' }] })).status, 400);
    const success = await send({ images: [image(), image()] });
    assert.equal(success.status, 200);
    assert.equal((await success.json()).items.length, 2);
    assert.equal(calls, 1);
    failure = Object.assign(new Error('provider internal details'), { status: 503 });
    const unavailable = await send({ images: [image()] });
    assert.equal(unavailable.status, 503);
    assert.match((await unavailable.json()).error, /مشغولة/);
    failure = Object.assign(new Error('not configured'), { status: 503, code: 'GEMINI_NOT_CONFIGURED' });
    const unconfigured = await send({ images: [image()] });
    assert.equal(unconfigured.status, 503);
    assert.match((await unconfigured.json()).error, /مفتاح Gemini/);
    failure = new Error('upstream failure');
    const failed = await send({ images: [image()] });
    assert.equal(failed.status, 502);
    assert.doesNotMatch((await failed.json()).error, /upstream failure/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
