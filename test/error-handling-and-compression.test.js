import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { EventEmitter } from 'node:events';
import express from 'express';
import {
  asyncHandler,
  createApp,
  createCompressionMiddleware,
  createGlobalErrorHandler,
  registerProcessErrorHandlers
} from '../server.js';

async function startServer(appInstance, t) {
  const server = appInstance.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { server, port: server.address().port };
}

function rawHttpGet({ port, path, headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks)
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('HTTP compression negotiates Brotli (br) and Gzip for HTML, JS, and JSON payloads with significant shrinkage', async t => {
  const app = createApp();
  const { port } = await startServer(app, t);

  // 1. Brotli compression on large JS asset (listings domain API; the
  // supabase-client.js barrel is now too small to measure shrinkage)
  const rawRes = await rawHttpGet({ port, path: '/src/features/listings/listings-api.js', headers: { 'Accept-Encoding': 'identity' } });
  const brRes = await rawHttpGet({ port, path: '/src/features/listings/listings-api.js', headers: { 'Accept-Encoding': 'br, gzip' } });
  const gzipRes = await rawHttpGet({ port, path: '/src/features/listings/listings-api.js', headers: { 'Accept-Encoding': 'gzip' } });

  assert.equal(brRes.status, 200);
  assert.equal(brRes.headers['content-encoding'], 'br');
  assert.match(String(brRes.headers.vary || ''), /Accept-Encoding/i);
  assert.ok(brRes.body.length < rawRes.body.length * 0.4, 'Brotli should shrink JS payload by >60%');
  assert.deepEqual(zlib.brotliDecompressSync(brRes.body), rawRes.body);

  assert.equal(gzipRes.status, 200);
  assert.equal(gzipRes.headers['content-encoding'], 'gzip');
  assert.ok(gzipRes.body.length < rawRes.body.length * 0.4, 'Gzip should shrink JS payload by >60%');
  assert.deepEqual(zlib.gunzipSync(gzipRes.body), rawRes.body);

  // 2. Compression on JSON payloads (> 1 KB threshold)
  const jsonApp = express();
  jsonApp.use(createCompressionMiddleware());
  const sampleListings = Array.from({ length: 40 }, (_, i) => ({
    id: `part_${i}`,
    partName: 'اسكترا دركسيون كهرباء كاملة بالموتور',
    make: 'toyota',
    model: 'corolla',
    year: '2016',
    price: 6800
  }));
  jsonApp.get('/api/parts', (_req, res) => res.json({ listings: sampleListings }));
  const { port: jsonPort } = await startServer(jsonApp, t);

  const jsonIdentity = await rawHttpGet({ port: jsonPort, path: '/api/parts', headers: { 'Accept-Encoding': 'identity' } });
  const jsonBr = await rawHttpGet({ port: jsonPort, path: '/api/parts', headers: { 'Accept-Encoding': 'br, gzip' } });
  const jsonGzip = await rawHttpGet({ port: jsonPort, path: '/api/parts', headers: { 'Accept-Encoding': 'gzip' } });

  assert.equal(jsonBr.headers['content-encoding'], 'br');
  assert.equal(jsonGzip.headers['content-encoding'], 'gzip');
  assert.ok(jsonBr.body.length < jsonIdentity.body.length * 0.25, 'Brotli should shrink repetitive JSON dramatically');
  assert.deepEqual(JSON.parse(zlib.brotliDecompressSync(jsonBr.body).toString('utf8')), { listings: sampleListings });
  assert.deepEqual(JSON.parse(zlib.gunzipSync(jsonGzip.body).toString('utf8')), { listings: sampleListings });

  // 3. Opt-out header x-no-compression bypasses compression
  const noComp = await rawHttpGet({
    port: jsonPort,
    path: '/api/parts',
    headers: { 'Accept-Encoding': 'br, gzip', 'x-no-compression': '1' }
  });
  assert.equal(noComp.headers['content-encoding'], undefined);
});

test('global error handler catches sync errors, asyncHandler rejections, malformed URIs, and never leaks stack traces', async t => {
  const logged = [];
  const mockLogger = {
    error: msg => logged.push(msg),
    warn: msg => logged.push(msg)
  };

  const errApp = express();
  errApp.get('/sync-boom', () => {
    throw new Error('secret-database-password-123');
  });
  errApp.get('/async-boom', asyncHandler(async () => {
    await Promise.resolve();
    throw new Error('async-failure-details');
  }));
  errApp.get('/bad-status', (_req, _res, next) => {
    const err = new Error('weird');
    err.status = 999;
    next(err);
  });
  errApp.get('/uri-error', () => {
    decodeURIComponent('%E0%A4%A');
  });
  errApp.use(createGlobalErrorHandler({ logger: mockLogger }));

  const { port } = await startServer(errApp, t);

  const syncRes = await fetch(`http://127.0.0.1:${port}/sync-boom`);
  assert.equal(syncRes.status, 500);
  const syncBody = await syncRes.json();
  assert.equal(syncBody.error, 'حدث خطأ غير متوقع في الخادم.');
  assert.equal(JSON.stringify(syncBody).includes('secret-database-password'), false);

  const asyncRes = await fetch(`http://127.0.0.1:${port}/async-boom`);
  assert.equal(asyncRes.status, 500);
  const asyncBody = await asyncRes.json();
  assert.equal(asyncBody.error, 'حدث خطأ غير متوقع في الخادم.');
  assert.equal(JSON.stringify(asyncBody).includes('async-failure-details'), false);

  const badStatusRes = await fetch(`http://127.0.0.1:${port}/bad-status`);
  assert.equal(badStatusRes.status, 500);

  const uriRes = await fetch(`http://127.0.0.1:${port}/uri-error`);
  assert.equal(uriRes.status, 400);
  const uriBody = await uriRes.json();
  assert.match(uriBody.error, /غير صالح/);

  // 5xx errors were logged structurally
  assert.ok(logged.length >= 3);
  const parsedLog = JSON.parse(logged[0]);
  assert.equal(parsedLog.event, 'http_unhandled_error');
  assert.equal(parsedLog.status, 500);
});

test('unknown /api/* and non-GET routes return clean JSON 404 without crashing', async t => {
  const app = createApp();
  const { port } = await startServer(app, t);

  const api404 = await fetch(`http://127.0.0.1:${port}/api/does-not-exist`);
  assert.equal(api404.status, 404);
  const apiBody = await api404.json();
  assert.match(apiBody.error, /غير موجود/);

  const post404 = await fetch(`http://127.0.0.1:${port}/unknown-endpoint`, { method: 'POST' });
  assert.equal(post404.status, 404);
  const postBody = await post404.json();
  assert.match(postBody.error, /غير موجود/);
});

test('registerProcessErrorHandlers captures unhandledRejection, exits cleanly on uncaughtException, and performs graceful SIGTERM shutdown', () => {
  const fakeProcess = new EventEmitter();
  let exitCode = null;
  fakeProcess.exit = (code) => { exitCode = code; };

  let serverClosed = false;
  const fakeServer = {
    close(cb) {
      serverClosed = true;
      cb();
    }
  };

  const logs = [];
  const mockLogger = {
    error: msg => logs.push(JSON.parse(msg)),
    warn: msg => logs.push(JSON.parse(msg))
  };

  const unregister = registerProcessErrorHandlers({
    processObj: fakeProcess,
    server: fakeServer,
    logger: mockLogger
  });

  fakeProcess.emit('unhandledRejection', new Error('detached-promise-err'));
  assert.equal(exitCode, null, 'Process should stay alive for logged unhandledRejection');
  assert.equal(logs[0].event, 'unhandledRejection');
  assert.equal(logs[0].message, 'detached-promise-err');

  fakeProcess.emit('SIGTERM');
  assert.equal(serverClosed, true);
  assert.equal(exitCode, 0);
  assert.equal(logs[1].event, 'graceful_shutdown');
  assert.equal(logs[1].signal, 'SIGTERM');

  unregister();
  assert.equal(fakeProcess.listenerCount('unhandledRejection'), 0);
  assert.equal(fakeProcess.listenerCount('uncaughtException'), 0);

  // Separate instance to verify uncaughtException triggers graceful shutdown with exit code 1
  const fatalProc = new EventEmitter();
  let fatalExitCode = null;
  fatalProc.exit = (code) => { fatalExitCode = code; };
  let fatalServerClosed = false;
  const fatalLogs = [];
  const unregisterFatal = registerProcessErrorHandlers({
    processObj: fatalProc,
    server: { close(cb) { fatalServerClosed = true; cb(); } },
    logger: {
      error: msg => fatalLogs.push(JSON.parse(msg)),
      warn: msg => fatalLogs.push(JSON.parse(msg))
    }
  });
  fatalProc.emit('uncaughtException', new Error('unexpected-throw'));
  assert.equal(fatalLogs[0].event, 'uncaughtException');
  assert.equal(fatalLogs[0].message, 'unexpected-throw');
  assert.equal(fatalLogs[1].event, 'graceful_shutdown');
  assert.equal(fatalLogs[1].signal, 'uncaughtException');
  assert.equal(fatalServerClosed, true);
  assert.equal(fatalExitCode, 1);
  unregisterFatal();
});
