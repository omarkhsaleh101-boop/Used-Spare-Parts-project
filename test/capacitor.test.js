import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  DEFAULT_MOBILE_API_BASE_URL,
  apiFetch,
  apiUrl,
  isNativeCapacitorPlatform,
  normalizeApiBaseUrl,
  resolveApiBaseUrl
} from '../api-client.js';
import { getCapacitorPlugin, initCapacitorNative } from '../capacitor-init.js';
import {
  CAPACITOR_ALLOWED_ORIGINS,
  createApp,
  isAllowedRequestOrigin,
  isCapacitorOrigin,
  resolveMobileApiBaseUrl
} from '../server.js';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

async function startTestServer(appInstance, t) {
  const server = appInstance.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

const nativeGlobal = { Capacitor: { isNativePlatform: () => true } };
const webGlobal = { Capacitor: { isNativePlatform: () => false } };

test('api-client: normalize + resolveApiBaseUrl for web vs Capacitor native', () => {
  assert.equal(normalizeApiBaseUrl('https://souqalasli.com///'), 'https://souqalasli.com');
  assert.equal(normalizeApiBaseUrl('ftp://souqalasli.com'), '');
  assert.equal(normalizeApiBaseUrl('not a url'), '');
  assert.equal(normalizeApiBaseUrl(''), '');

  assert.equal(isNativeCapacitorPlatform(nativeGlobal), true);
  assert.equal(isNativeCapacitorPlatform(webGlobal), false);
  assert.equal(isNativeCapacitorPlatform({}), false);

  assert.equal(resolveApiBaseUrl({ globalObj: webGlobal }), '');
  assert.equal(resolveApiBaseUrl({ globalObj: nativeGlobal }), DEFAULT_MOBILE_API_BASE_URL);
  assert.equal(
    resolveApiBaseUrl({ globalObj: { ...nativeGlobal, __SOUQ_API_BASE_URL__: 'https://staging.example.com/' } }),
    'https://staging.example.com'
  );
  assert.equal(
    resolveApiBaseUrl({ configured: 'https://configured.example.com', globalObj: nativeGlobal }),
    'https://configured.example.com'
  );
});

test('api-client: apiUrl keeps web paths relative and prefixes native calls with the backend origin', () => {
  assert.equal(apiUrl('/api/orders/request', { globalObj: webGlobal }), '/api/orders/request');
  assert.equal(
    apiUrl('/api/orders/request', { globalObj: nativeGlobal }),
    `${DEFAULT_MOBILE_API_BASE_URL}/api/orders/request`
  );
  assert.equal(apiUrl('https://cdn.example.com/x.js', { globalObj: nativeGlobal }), 'https://cdn.example.com/x.js');
  assert.equal(apiUrl('//cdn.example.com/x.js', { globalObj: nativeGlobal }), '//cdn.example.com/x.js');
  assert.equal(apiUrl('local-file.csv', { globalObj: nativeGlobal }), 'local-file.csv');
  assert.equal(apiUrl('/downloads/manual.docx', { globalObj: webGlobal }), '/downloads/manual.docx');
});

test('api-client: apiFetch rewrites string inputs only on native', async () => {
  const originalFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push([url, init]);
    return { ok: true };
  };
  try {
    await apiFetch('/api/sellers/count', { method: 'GET' }, { globalObj: nativeGlobal });
    await apiFetch('/api/sellers/count', { method: 'GET' }, { globalObj: webGlobal });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(seen[0], [`${DEFAULT_MOBILE_API_BASE_URL}/api/sellers/count`, { method: 'GET' }]);
  assert.deepEqual(seen[1], ['/api/sellers/count', { method: 'GET' }]);
});

test('capacitor-init is a safe no-op outside a native WebView', async () => {
  assert.equal(getCapacitorPlugin('StatusBar', {}), null);
  assert.equal(await initCapacitorNative(), false);
});

test('capacitor.config.json + package.json declare the mobile app and plugins', async () => {
  const config = JSON.parse(await readFile(path.join(rootDir, 'capacitor.config.json'), 'utf8'));
  assert.equal(config.appId, 'com.sparesouq.app');
  assert.equal(config.appName, 'Spare Souq');
  assert.equal(config.webDir, 'www');
  assert.equal(config.server.androidScheme, 'https');
  assert.equal(config.server.iosScheme, 'capacitor');
  assert.ok(config.plugins?.StatusBar);
  assert.ok(config.plugins?.PushNotifications);

  const pkg = JSON.parse(await readFile(path.join(rootDir, 'package.json'), 'utf8'));
  for (const dep of [
    '@capacitor/core',
    '@capacitor/cli',
    '@capacitor/android',
    '@capacitor/ios',
    '@capacitor/app',
    '@capacitor/camera',
    '@capacitor/push-notifications',
    '@capacitor/status-bar'
  ]) {
    assert.ok(pkg.dependencies?.[dep], `${dep} must be a runtime dependency`);
  }
  assert.match(pkg.scripts?.['build:mobile'] || '', /scripts\/build-mobile\.mjs/);
});

test('build:mobile produces a clean static bundle without server-only files', async () => {
  const result = spawnSync(process.execPath, ['scripts/build-mobile.mjs'], {
    cwd: rootDir,
    encoding: 'utf8',
    env: { ...process.env, MOBILE_API_BASE_URL: 'https://backend.example.test' }
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);

  const exists = async (relative) => {
    try {
      await stat(path.join(rootDir, relative));
      return true;
    } catch {
      return false;
    }
  };

  assert.equal(await exists('www/index.html'), true);
  assert.equal(await exists('www/buyer_account/index.html'), true);
  assert.equal(await exists('www/sellers/index.html'), true);
  assert.equal(await exists('www/explorer/index.html'), true);
  assert.equal(await exists('www/vendor/supabase.js'), true);
  assert.equal(await exists('www/server.js'), false);
  assert.equal(await exists('www/src/lib/supabase-server.js'), false);
  assert.equal(await exists('www/test'), false);
  assert.equal(await exists('www/supabase'), false);
  assert.equal(await exists('www/scripts'), false);

  const bundledApiClient = await readFile(path.join(rootDir, 'www/api-client.js'), 'utf8');
  assert.match(bundledApiClient, /DEFAULT_MOBILE_API_BASE_URL\s*=\s*"https:\/\/backend\.example\.test"/);
});

test('server allows Capacitor WebView origins even with a restrictive ALLOWED_ORIGINS', () => {
  assert.deepEqual([...CAPACITOR_ALLOWED_ORIGINS], ['capacitor://localhost', 'http://localhost', 'https://localhost']);
  assert.equal(isCapacitorOrigin('capacitor://localhost'), true);
  assert.equal(isCapacitorOrigin('http://localhost'), true);
  assert.equal(isCapacitorOrigin('https://localhost:8100'), true);
  assert.equal(isCapacitorOrigin('https://localhost.evil.example'), false);
  assert.equal(isCapacitorOrigin('https://evil.example'), false);

  const env = { ALLOWED_ORIGINS: 'https://souqalasli.com' };
  assert.equal(isAllowedRequestOrigin({ headers: { origin: 'capacitor://localhost', host: 'internal:3000' } }, env), true);
  assert.equal(isAllowedRequestOrigin({ headers: { origin: 'http://localhost', host: 'internal:3000' } }, env), true);
  assert.equal(isAllowedRequestOrigin({ headers: { origin: 'https://evil.example', host: 'internal:3000' } }, env), false);
  assert.equal(isAllowedRequestOrigin({ headers: { host: 'internal:3000' } }, env), false);
});

test('resolveMobileApiBaseUrl prefers MOBILE_API_BASE_URL, then API_BASE_URL, then APP_URL', () => {
  assert.equal(resolveMobileApiBaseUrl({ MOBILE_API_BASE_URL: 'https://mobile.example.com/', API_BASE_URL: 'https://api.example.com', APP_URL: 'https://app.example.com' }), 'https://mobile.example.com');
  assert.equal(resolveMobileApiBaseUrl({ API_BASE_URL: 'https://api.example.com', APP_URL: 'https://app.example.com' }), 'https://api.example.com');
  assert.equal(resolveMobileApiBaseUrl({ APP_URL: 'https://app.example.com' }), 'https://app.example.com');
  assert.equal(resolveMobileApiBaseUrl({}), '');
});

test('CORS preflight + Delete Account endpoint (auth, confirmation, profile cleanup, auth deletion)', async (t) => {
  const deletedUserIds = [];
  const profileDeletes = [];
  const fakeAdminClient = {
    from(table) {
      return {
        delete() {
          return {
            eq: async (column, id) => {
              profileDeletes.push([table, column, id]);
              return { error: null };
            }
          };
        }
      };
    },
    auth: {
      admin: {
        deleteUser: async (id) => {
          deletedUserIds.push(id);
          return { error: null };
        }
      }
    }
  };

  const app = createApp({
    logger: { error() {}, warn() {} },
    env: {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
      SUPABASE_SECRET_KEY: 'sb_secret_test_should_never_leak',
      MOBILE_API_BASE_URL: 'https://backend.example.test/',
      ALLOWED_ORIGINS: 'https://souqalasli.com'
    },
    verifyIdToken: async (token) => {
      if (token === 'valid-token') return { uid: 'user-123', isAnonymous: false };
      if (token === 'anon-token') return { uid: 'anon-1', isAnonymous: true };
      const err = new Error('invalid token');
      err.status = 401;
      throw err;
    },
    getAdminClient: () => fakeAdminClient
  });
  const base = await startTestServer(app, t);

  const publicConfigRes = await fetch(`${base}/api/config/public`);
  assert.equal(publicConfigRes.status, 200);
  const publicConfig = await publicConfigRes.json();
  assert.equal(publicConfig.mobileApiBaseUrl, 'https://backend.example.test');
  assert.equal(publicConfig.apiBaseUrl, 'https://backend.example.test');
  assert.equal(JSON.stringify(publicConfig).includes('sb_secret_'), false);

  const preflight = await fetch(`${base}/api/account/delete`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'capacitor://localhost',
      'Access-Control-Request-Method': 'DELETE',
      'Access-Control-Request-Headers': 'authorization, content-type'
    }
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'capacitor://localhost');

  const evilPreflight = await fetch(`${base}/api/account/delete`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'DELETE' }
  });
  assert.equal(evilPreflight.status, 403);
  assert.equal(evilPreflight.headers.get('access-control-allow-origin'), null);

  const noAuth = await fetch(`${base}/api/account/delete`, {
    method: 'DELETE',
    headers: { Origin: 'capacitor://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmation: 'DELETE' })
  });
  assert.equal(noAuth.status, 401);

  const badToken = await fetch(`${base}/api/account/delete`, {
    method: 'DELETE',
    headers: { Origin: 'capacitor://localhost', 'Content-Type': 'application/json', Authorization: 'Bearer nope' },
    body: JSON.stringify({ confirmation: 'DELETE' })
  });
  assert.equal(badToken.status, 401);

  const noConfirmation = await fetch(`${base}/api/account/delete`, {
    method: 'DELETE',
    headers: { Origin: 'capacitor://localhost', 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
    body: JSON.stringify({})
  });
  assert.equal(noConfirmation.status, 400);

  const anonymous = await fetch(`${base}/api/account/delete`, {
    method: 'DELETE',
    headers: { Origin: 'capacitor://localhost', 'Content-Type': 'application/json', Authorization: 'Bearer anon-token' },
    body: JSON.stringify({ confirmation: 'DELETE' })
  });
  assert.equal(anonymous.status, 403);

  const deleted = await fetch(`${base}/api/account/delete`, {
    method: 'DELETE',
    headers: { Origin: 'capacitor://localhost', 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
    body: JSON.stringify({ confirmation: 'DELETE' })
  });
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { deleted: true, userId: 'user-123' });
  assert.deepEqual(deletedUserIds, ['user-123']);
  assert.deepEqual(profileDeletes, [
    ['buyer_profiles', 'id', 'user-123'],
    ['seller_profiles', 'id', 'user-123']
  ]);

  const deletedViaPost = await fetch(`${base}/api/account/delete`, {
    method: 'POST',
    headers: { Origin: 'https://localhost', 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
    body: JSON.stringify({ confirm: true })
  });
  assert.equal(deletedViaPost.status, 200);
  assert.deepEqual(deletedUserIds, ['user-123', 'user-123']);
});

test('Delete Account returns 503 when the server admin client is not configured', async (t) => {
  const app = createApp({
    logger: { error() {}, warn() {} },
    env: {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test'
    },
    verifyIdToken: async () => ({ uid: 'user-123', isAnonymous: false }),
    getAdminClient: () => {
      throw new Error('SUPABASE_SECRET_KEY is not configured on the server.');
    }
  });
  const base = await startTestServer(app, t);

  const res = await fetch(`${base}/api/account/delete`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
    body: JSON.stringify({ confirmation: 'DELETE' })
  });
  assert.equal(res.status, 503);
});

test('profile settings expose Delete Account UI and pages use safe-area viewports', async () => {
  const buyerHtml = await readFile(path.join(rootDir, 'buyer_account/code.html'), 'utf8');
  assert.match(buyerHtml, /id="buyer-delete-account-btn"/);
  assert.match(buyerHtml, /id="buyer-delete-confirm"/);
  assert.match(buyerHtml, /deleteCurrentAccount/);

  const sellerHtml = await readFile(path.join(rootDir, 'seller_account/code.html'), 'utf8');
  assert.match(sellerHtml, /id="seller-delete-account-btn"/);
  assert.match(sellerHtml, /id="seller-delete-confirm"/);
  assert.match(sellerHtml, /deleteCurrentAccount/);

  const supabaseClient = await readFile(path.join(rootDir, 'supabase-client.js'), 'utf8');
  assert.match(supabaseClient, /export async function deleteCurrentAccount/);
  assert.match(supabaseClient, /apiUrl\('\/api\/account\/delete'\)/);

  const inputCss = await readFile(path.join(rootDir, 'src/styles/input.css'), 'utf8');
  assert.match(inputCss, /env\(safe-area-inset-top/);
  assert.match(inputCss, /env\(safe-area-inset-bottom/);
  const appCss = await readFile(path.join(rootDir, 'app.css'), 'utf8');
  assert.match(appCss, /safe-area-inset-top/);
  assert.match(appCss, /safe-area-inset-bottom/);

  for (const page of ['home_page/code.html', 'buyer_account/code.html', 'seller_account/code.html']) {
    const html = await readFile(path.join(rootDir, page), 'utf8');
    assert.match(html, /viewport-fit=cover/, `${page} must opt into safe-area insets`);
  }
});
