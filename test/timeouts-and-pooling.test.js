import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import {
  DEFAULT_CONNECTION_LIMITS,
  DEFAULT_TIMEOUTS,
  createConcurrencyLimiter,
  fetchWithTimeout,
  withTimeout
} from '../src/shared/lib/network-guards.js';
import {
  configureServerTimeouts,
  createApp,
  createRequestTimeoutMiddleware
} from '../server.js';

async function startTestServer(appOrServer, t) {
  const server = typeof appOrServer.listen === 'function' && !appOrServer.listening
    ? appOrServer.listen(0, '127.0.0.1')
    : appOrServer;
  if (!server.listening) {
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
  }
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test('withTimeout resolves fast promises and rejects stalled operations with network/timeout', async () => {
  const fast = await withTimeout(async () => 'ok', 200, 'fast-op');
  assert.equal(fast, 'ok');

  await assert.rejects(
    () => withTimeout(() => new Promise(() => {}), 40, 'stalled-op'),
    err => {
      assert.equal(err.code, 'network/timeout');
      assert.equal(err.isTimeout, true);
      assert.equal(err.operation, 'stalled-op');
      assert.equal(err.timeoutMs, 40);
      return true;
    }
  );
});

test('fetchWithTimeout aborts stalled HTTP requests via AbortController and forwards healthy responses', async t => {
  const mockServer = http.createServer((req, res) => {
    if (req.url === '/fast') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('fast-ok');
      return;
    }
    // Intentionally stall /slow until client aborts
    const timer = setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200);
        res.end('too-late');
      }
    }, 5_000);
    timer.unref();
    req.once('close', () => clearTimeout(timer));
  });
  const { base } = await startTestServer(mockServer, t);

  const okRes = await fetchWithTimeout(`${base}/fast`, { timeoutMs: 500 });
  assert.equal(okRes.status, 200);
  assert.equal(await okRes.text(), 'fast-ok');

  let abortSeen = false;
  await assert.rejects(
    () => fetchWithTimeout(`${base}/slow`, { timeoutMs: 60 }, (url, opts) => {
      opts.signal.addEventListener('abort', () => { abortSeen = true; });
      return fetch(url, opts);
    }),
    err => err.code === 'network/timeout' && err.isTimeout === true
  );
  assert.equal(abortSeen, true, 'AbortController signal must abort underlying request on timeout');
});

test('createConcurrencyLimiter caps concurrent DB operations and releases slots after errors', async () => {
  const pool = createConcurrencyLimiter(3);
  let inFlight = 0;
  let peakInFlight = 0;

  const tasks = Array.from({ length: 10 }, (_, idx) => pool.run(async () => {
    inFlight += 1;
    peakInFlight = Math.max(peakInFlight, inFlight);
    await new Promise(resolve => setTimeout(resolve, 15));
    inFlight -= 1;
    if (idx === 2) {
      throw new Error('simulated-failure');
    }
    return idx;
  }));

  const settled = await Promise.allSettled(tasks);
  assert.equal(peakInFlight, 3, 'Peak concurrent tasks must never exceed configured pool limit');
  assert.equal(settled.filter(r => r.status === 'fulfilled').length, 9);
  assert.equal(settled.filter(r => r.status === 'rejected').length, 1);
  assert.deepEqual(pool.getStats(), { active: 0, queued: 0, maxConcurrent: 3 });
});

test('configureServerTimeouts sets safe HTTP timeouts and maxConnections ceiling', async t => {
  const app = createApp();
  const { server } = await startTestServer(app, t);

  configureServerTimeouts(server);
  assert.equal(server.keepAliveTimeout, DEFAULT_TIMEOUTS.serverKeepAliveMs);
  assert.equal(server.headersTimeout, DEFAULT_TIMEOUTS.serverHeadersMs);
  assert.ok(
    server.headersTimeout > server.keepAliveTimeout,
    'headersTimeout must strictly exceed keepAliveTimeout to avoid reverse-proxy race conditions'
  );
  assert.equal(server.requestTimeout, DEFAULT_TIMEOUTS.serverRequestMs);
  assert.equal(server.maxConnections, DEFAULT_CONNECTION_LIMITS.serverMaxConnections);
  assert.ok(server.maxConnections > 0 && Number.isFinite(server.maxConnections));

  // Verify headersTimeout is automatically clamped above keepAliveTimeout if misconfigured
  configureServerTimeouts(server, { keepAliveTimeout: 12_000, headersTimeout: 10_000 });
  assert.equal(server.headersTimeout, 13_000);
});

test('createRequestTimeoutMiddleware returns 504 JSON if an Express handler hangs', async t => {
  const app = createApp({ requestTimeoutMs: 60 });
  // Attach a route directly via express middleware before catch-all using a fresh sub-app
  const { default: express } = await import('express');
  const timeoutApp = express();
  timeoutApp.use(createRequestTimeoutMiddleware(50));
  timeoutApp.get('/hang', (_req, _res) => {
    // Intentionally never respond
  });
  timeoutApp.get('/ok', (_req, res) => {
    res.json({ ok: true });
  });

  const { base } = await startTestServer(timeoutApp, t);

  const okRes = await fetch(`${base}/ok`);
  assert.equal(okRes.status, 200);
  assert.deepEqual(await okRes.json(), { ok: true });

  const timedOutRes = await fetch(`${base}/hang`);
  assert.equal(timedOutRes.status, 504);
  const body = await timedOutRes.json();
  assert.match(body.error, /انتهت مهلة/);
  assert.ok(app);
});

test('supabase-client, service worker, and HTML pages wire singleton pooling, query caps, and explicit timeouts', async () => {
  const [supabaseClient, supabaseLib, swCode, importPage, buyerAccount] = await Promise.all([
    Promise.all([
      readFile(new URL('../src/features/auth/auth-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/listings/listings-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/orders/orders-api.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n')),
    readFile(new URL('../src/shared/lib/supabase.js', import.meta.url), 'utf8'),
    readFile(new URL('../sw.js', import.meta.url), 'utf8'),
    Promise.all([
      readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n')),
    readFile(new URL('../buyer_account/code.html', import.meta.url), 'utf8')
  ]);

  // Singleton Supabase client initialization + bounded DB concurrency pool + query limits + timeouts
  assert.match(supabaseLib, /if \(supabaseSingleton\) return supabaseSingleton;/);
  assert.match(supabaseClient, /createConcurrencyLimiter\(DEFAULT_CONNECTION_LIMITS\.maxConcurrentDbRequests\)/);
  assert.match(supabaseClient, /\.limit\(DEFAULT_CONNECTION_LIMITS\.maxListingsQueryLimit\)/);
  assert.match(supabaseClient, /\.limit\(DEFAULT_CONNECTION_LIMITS\.maxOrdersQueryLimit\)/);
  assert.match(supabaseClient, /runDbOperation\(/);

  // Service worker uses AbortController timeouts for navigation & asset fetches
  assert.match(swCode, /new AbortController\(\)/);
  assert.match(swCode, /fetchWithTimeout\(event\.request,\s*SW_NAVIGATE_TIMEOUT_MS\)/);
  assert.match(swCode, /fetchWithTimeout\(event\.request,\s*SW_ASSET_TIMEOUT_MS\)/);

  // Bulk import sample CSV fetch uses fetchWithTimeout
  assert.match(importPage, /fetchWithTimeout\('\/sample_spare_parts_import\.csv'/);

  // Buyer account detaches live Realtime subscription on pagehide
  assert.match(buyerAccount, /addEventListener\("pagehide",\s*\(\)\s*=>\s*\{[\s\S]*unsubscribeOrders\?\.\(\)/);
});
