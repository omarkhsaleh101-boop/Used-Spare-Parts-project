import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import {
  createErrorMonitor,
  parseSentryDsn,
  runNonBlocking,
  scrubSensitiveData
} from '../src/shared/server/error-monitoring.js';
import {
  buildClientErrorReport,
  installClientErrorMonitoring,
  reportClientError,
  resetClientErrorMonitorForTesting
} from '../src/shared/lib/error-reporting-client.js';
import { dedupeInFlight } from '../src/shared/lib/client-cache.js';
import {
  createApp,
  createGlobalErrorHandler,
  registerProcessErrorHandlers
} from '../server.js';

async function startTestServer(t, appInstance) {
  const server = appInstance.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('parseSentryDsn validates standard Sentry DSNs and rejects malformed values', () => {
  const parsed = parseSentryDsn('https://abc123key@o450123.ingest.sentry.io/9876543');
  assert.deepEqual(parsed, {
    endpoint: 'https://o450123.ingest.sentry.io/api/9876543/store/',
    publicKey: 'abc123key',
    projectId: '9876543',
    host: 'o450123.ingest.sentry.io'
  });

  assert.equal(parseSentryDsn(''), null);
  assert.equal(parseSentryDsn('not-a-url'), null);
  assert.equal(parseSentryDsn('https://missing-key.ingest.sentry.io/123'), null);
  assert.equal(parseSentryDsn('https://key@sentry.io/non-numeric-project'), null);
});

test('scrubSensitiveData redacts tokens, passwords, cookies, and API keys recursively', () => {
  const scrubbed = scrubSensitiveData({
    path: '/api/media/presign',
    headers: {
      authorization: 'Bearer secret-jwt',
      cookie: 'sid=123',
      'x-api-key': 'sk-live-123',
      'user-agent': 'MobileSafari'
    },
    nested: { password: 'pw', safe: 'ok' }
  });

  assert.equal(scrubbed.path, '/api/media/presign');
  assert.equal(scrubbed.headers.authorization, '[Filtered]');
  assert.equal(scrubbed.headers.cookie, '[Filtered]');
  assert.equal(scrubbed.headers['x-api-key'], '[Filtered]');
  assert.equal(scrubbed.headers['user-agent'], 'MobileSafari');
  assert.equal(scrubbed.nested.password, '[Filtered]');
  assert.equal(scrubbed.nested.safe, 'ok');
});

test('createErrorMonitor dispatches asynchronously to Sentry without blocking callers and scrubs secrets', async () => {
  const disabled = createErrorMonitor({ env: {} });
  assert.equal(disabled.isEnabled(), false);
  assert.equal(disabled.getProvider(), 'console-only');
  assert.equal(disabled.captureException(new Error('noop')).dispatched, false);

  const sentRequests = [];
  let resolveSlowSentry;
  const slowSentryPromise = new Promise(resolve => { resolveSlowSentry = resolve; });

  const monitor = createErrorMonitor({
    env: {
      SENTRY_DSN: 'https://pub999@o123.ingest.sentry.io/456789',
      SENTRY_ENVIRONMENT: 'staging',
      SENTRY_RELEASE: '1.2.3'
    },
    fetchImpl: async (url, options) => {
      sentRequests.push({
        url,
        headers: options.headers,
        body: JSON.parse(options.body)
      });
      await slowSentryPromise;
      return new Response('{}', { status: 200 });
    },
    logger: { warn() {} }
  });

  assert.equal(monitor.isEnabled(), true);
  assert.equal(monitor.getProvider(), 'sentry');

  // Must return synchronously without waiting for the slow Sentry HTTP call
  const start = Date.now();
  const receipt = monitor.captureException(new Error('DB write boom'), {
    path: '/api/test',
    extra: { authorization: 'Bearer top-secret', sellerId: 'u1' }
  });
  const elapsed = Date.now() - start;
  assert.equal(receipt.dispatched, true);
  assert.match(receipt.eventId, /^[a-f0-9]{32}$/);
  assert.ok(elapsed < 50, `captureException should not block caller (took ${elapsed}ms)`);

  // Allow setImmediate background task to invoke fetchImpl
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sentRequests.length, 1);
  assert.equal(sentRequests[0].url, 'https://o123.ingest.sentry.io/api/456789/store/');
  assert.match(sentRequests[0].headers['X-Sentry-Auth'], /sentry_key=pub999/);
  assert.equal(sentRequests[0].body.environment, 'staging');
  assert.equal(sentRequests[0].body.release, '1.2.3');
  assert.equal(sentRequests[0].body.extra.authorization, '[Filtered]');
  assert.equal(sentRequests[0].body.extra.sellerId, 'u1');

  resolveSlowSentry();
});

test('runNonBlocking isolates background failures so they never crash the process', async () => {
  const warnings = [];
  runNonBlocking(
    async () => { throw new Error('background failure'); },
    { logger: { warn: msg => warnings.push(msg) }, label: 'test_bg' }
  );
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /test_bg_failed/);
});

test('GET /health and GET /healthz return non-blocking uptime health payload without rate-limit interference', async t => {
  const appInstance = createApp({
    env: { SENTRY_DSN: 'https://pub@o1.ingest.sentry.io/42' },
    // Set an ultra-tight general rate limit to verify /health bypasses it
    rateLimitOverrides: { generalMax: 1, generalWindowMs: 60_000 }
  });
  const base = await startTestServer(t, appInstance);

  for (const route of ['/health', '/healthz', '/health']) {
    const res = await fetch(`${base}${route}`);
    assert.equal(res.status, 200, route);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.stateless, true);
    assert.equal(typeof body.uptimeSeconds, 'number');
    assert.match(body.timestamp, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(body.errorMonitoring.enabled, true);
    assert.equal(body.errorMonitoring.provider, 'sentry');
    // Ensure DSN secret is never exposed in health check output
    assert.ok(!JSON.stringify(body).includes('pub@'));
  }
});

test('POST /api/monitoring/client-error responds immediately with 202 and forwards asynchronously', async t => {
  const captured = [];
  const logs = [];
  const appInstance = createApp({
    logger: { error: msg => logs.push(msg), warn() {} },
    errorMonitor: {
      isEnabled: () => true,
      getProvider: () => 'sentry',
      captureException(err, ctx) {
        captured.push({ message: err.message, ctx });
        return { eventId: 'evt1', dispatched: true };
      }
    }
  });
  const base = await startTestServer(t, appInstance);

  // Rejects empty message
  const badRes = await fetch(`${base}/api/monitoring/client-error`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: '' })
  });
  assert.equal(badRes.status, 400);

  // Accepts valid client error immediately with 202 Accepted
  const okRes = await fetch(`${base}/api/monitoring/client-error`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: 'TypeError: Cannot read properties of null',
      page: '/listing_page',
      source: '/src/features/listings/parts-search-ui.js',
      lineno: 42
    })
  });
  assert.equal(okRes.status, 202);
  assert.deepEqual(await okRes.json(), { accepted: true });
  assert.equal(captured.length, 1);
  assert.equal(captured[0].ctx.source, 'client');
  assert.equal(captured[0].ctx.page, '/listing_page');
  assert.equal(logs.length, 1);
});

test('global error handler and process error handlers hook into errorMonitor', () => {
  const captured = [];
  const mockMonitor = {
    captureException(err, ctx) {
      captured.push({ err, ctx });
    }
  };
  const silentLogger = { error() {}, warn() {} };

  const handler = createGlobalErrorHandler({ logger: silentLogger, errorMonitor: mockMonitor });
  let statusCode = null;
  let body = null;
  const res = {
    headersSent: false,
    status(code) { statusCode = code; return this; },
    json(payload) { body = payload; return this; }
  };
  handler(new Error('Crash in route'), { method: 'GET', originalUrl: '/boom' }, res, () => {});
  assert.equal(statusCode, 500);
  assert.ok(body?.error);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].ctx.event, 'http_unhandled_error');

  const fakeProc = new EventEmitter();
  fakeProc.exit = () => {};
  const unregister = registerProcessErrorHandlers({
    processObj: fakeProc,
    logger: silentLogger,
    errorMonitor: mockMonitor
  });
  fakeProc.emit('unhandledRejection', new Error('detached promise'));
  fakeProc.emit('uncaughtException', new Error('sync throw'));
  unregister();
  assert.equal(captured.length, 3);
  assert.equal(captured[1].ctx.event, 'unhandledRejection');
  assert.equal(captured[2].ctx.event, 'uncaughtException');
});

test('dedupeInFlight coalesces concurrent async requests to prevent cold-start stampedes', async () => {
  let calls = 0;
  const load = () => dedupeInFlight('test-stampede-key', async () => {
    calls += 1;
    await new Promise(resolve => setTimeout(resolve, 25));
    return { ok: true };
  });

  const [a, b, c] = await Promise.all([load(), load(), load()]);
  assert.equal(calls, 1);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(c.ok, true);
});

test('client error reporter deduplicates, enforces burst cap, and uses sendBeacon non-blockingly', () => {
  resetClientErrorMonitorForTesting();
  const beacons = [];
  const fakeBeacon = (url, blob) => {
    beacons.push({ url, blob });
    return true;
  };

  assert.equal(reportClientError({ message: 'Crash A', page: '/home' }, { sendBeaconImpl: fakeBeacon }), true);
  // Duplicate fingerprint ignored
  assert.equal(reportClientError({ message: 'Crash A', page: '/home' }, { sendBeaconImpl: fakeBeacon }), false);
  // Different errors accepted up to burst cap (5 total)
  for (let i = 1; i <= 6; i++) {
    reportClientError({ message: `Crash ${i}`, page: '/home' }, { sendBeaconImpl: fakeBeacon });
  }
  assert.equal(beacons.length, 5);
  assert.equal(beacons[0].url, '/api/monitoring/client-error');

  // Verify window listener installation works once
  resetClientErrorMonitorForTesting();
  const listeners = new Map();
  const fakeWindow = {
    location: { pathname: '/listing_page' },
    addEventListener(type, fn) { listeners.set(type, fn); }
  };
  assert.equal(installClientErrorMonitoring(fakeWindow), true);
  assert.equal(installClientErrorMonitoring(fakeWindow), false);
  assert.ok(listeners.has('error'));
  assert.ok(listeners.has('unhandledrejection'));

  const payload = buildClientErrorReport({ message: 'x'.repeat(800), page: '/product' });
  assert.equal(payload.message.length, 500);
});

test('server.js contains no synchronous blocking fs/exec calls and seller uploads use bounded concurrency', async () => {
  const serverSource = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  assert.doesNotMatch(serverSource, /\b(readFileSync|writeFileSync|execSync|spawnSync)\b/);

  const productCreationHtml = `${await readFile(new URL('../seller_product_creation/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-creation.page.js', import.meta.url), 'utf8')}`;
  assert.match(productCreationHtml, /Promise\.allSettled\(batch\.map/);

  const supabaseClientJs = await Promise.all([
      readFile(new URL('../src/features/auth/auth-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/seller-api.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n'));
  assert.match(supabaseClientJs, /sync_seller_track_inventory/);
  assert.match(supabaseClientJs, /installClientErrorMonitoring\(\)/);
});
