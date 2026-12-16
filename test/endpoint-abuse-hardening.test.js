import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../server.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('Excel parsing and AI scanning require an active seller and enforce per-seller quotas', async () => {
  const sellers = { 'seller-1': { id: 'seller-1', is_suspended: false }, 'seller-2': { id: 'seller-2', is_suspended: true } };
  let scanCalls = 0;
  const app = createApp({
    rateLimitOverrides: { sellerScanMax: 2, sellerXlsxMax: 1 },
    verifyIdToken: async token => ({ uid: token, isAnonymous: false }),
    resolveAdmin: async () => ({ isAdmin: false }),
    getAdminClient: () => ({
      from: () => ({
        select() { return this; },
        eq(_col, val) { this.uid = val; return this; },
        async maybeSingle() { return { data: sellers[this.uid] || null, error: null }; }
      })
    }),
    scanHandwrittenSheet: async () => {
      scanCalls += 1;
      return { order_meta: {}, ignored_headers: [], bundles: [], items: [] };
    },
    logger: { error() {}, warn() {}, info() {} }
  });
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const scan = token => fetch(`${base}/api/scan-handwritten-sheet`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ mode: 'inventory', mimeType: 'image/png', imageBase64: PNG })
  });
  try {
    assert.equal((await scan('')).status, 401, 'anonymous scan rejected');
    assert.equal((await scan('buyer-1')).status, 403, 'buyer account cannot burn Gemini quota');
    assert.equal((await scan('seller-2')).status, 403, 'suspended seller rejected');
    assert.equal(scanCalls, 0);
    assert.equal((await scan('seller-1')).status, 200);
    assert.equal((await scan('seller-1')).status, 200);
    const limited = await scan('seller-1');
    assert.equal(limited.status, 429, 'per-seller scan quota enforced');
    assert.match((await limited.json()).error, /حد مسح الأوراق/);
    assert.equal(scanCalls, 2, 'quota blocks before calling Gemini');

    const template = Buffer.from(await (await fetch(`${base}/api/import-template.xlsx`)).arrayBuffer());
    const parse = token => fetch(`${base}/api/import/parse-xlsx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: template
    });
    assert.equal((await parse('')).status, 401, 'anonymous Excel parsing rejected');
    assert.equal((await parse('buyer-1')).status, 403, 'buyer Excel parsing rejected');
    assert.equal((await parse('seller-1')).status, 200, 'active seller can still import');
    assert.equal((await parse('seller-1')).status, 429, 'per-seller Excel quota enforced');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
