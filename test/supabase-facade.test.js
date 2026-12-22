import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SRC_CLIENT_MODULES } from '../src/shared/server/static-assets.js';

// Phase 5A: supabase-client.js is a barrel over six domain *-api.js modules.
// The barrel surface must stay exactly the pre-split surface (114 symbols
// across the original 112 export statements), and only auth-api.js may
// import the browser Supabase client, so session state is never duplicated.
const API_MODULES = [
  'src/features/auth/auth-api.js',
  'src/features/seller/seller-api.js',
  'src/features/listings/listings-api.js',
  'src/features/orders/orders-api.js',
  'src/features/orders/custom-requests-api.js',
  'src/features/admin/platform-settings-api.js'
];

test('barrel re-exports the full original symbol surface', async () => {
  const barrel = await import('../supabase-client.js');
  const names = Object.keys(barrel);
  assert.equal(names.length, 114);
  for (const name of [
    'supabase', 'auth', 'signInSellerAccount', 'saveBuyerProfile',
    'getSellerProfile', 'fetchPublicSellers', 'syncCartItems',
    'APPROVED_LISTINGS_INVALIDATED_AT_KEY', 'fetchApprovedListings',
    'uploadListingPhoto', 'createOrderRequest', 'submitSellerRating',
    'submitCustomRequest', 'fetchSellerAssignedCustomRequests',
    'DEFAULT_PLATFORM_SETTINGS', 'fetchPlatformSettings'
  ]) {
    assert.ok(name in barrel, `barrel must export ${name}`);
  }
});

test('only auth-api imports the browser Supabase client; domain modules share it via auth-api', () => {
  for (const mod of API_MODULES) {
    const source = fs.readFileSync(new URL(`../${mod}`, import.meta.url), 'utf8');
    if (mod.endsWith('auth/auth-api.js')) {
      assert.match(source, /from '\.\.\/\.\.\/shared\/lib\/supabase\.js'/);
    } else {
      assert.doesNotMatch(source, /lib\/supabase\.js/, `${mod} must not import the client directly`);
      assert.match(source, /from '\.\.\/auth\/auth-api\.js'/, `${mod} shares the client via auth-api`);
    }
    assert.doesNotMatch(source, /\.js\?/, `${mod} must use canonical unversioned module URLs`);
  }
});

test('domain API modules are registered no-cache and precached', () => {
  const byRoute = new Map(SRC_CLIENT_MODULES.map((mod) => [mod.route, mod]));
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const mod of API_MODULES) {
    const entry = byRoute.get(`/${mod}`);
    assert.ok(entry, `static-assets must serve /${mod}`);
    assert.equal(entry.noCache, true, `/${mod} keeps the barrel's no-cache policy`);
    assert.ok(sw.includes(`'/${mod}'`), `sw.js must precache /${mod}`);
  }
});

// Phase 5B: every app caller imports its domain *-api.js directly; the
// barrel remains only as a legacy alias for stale cached pages, and only
// auth-api.js may import src/shared/lib/supabase.js.
test('no app caller imports the supabase-client barrel or the raw client', () => {
  const root = new URL('..', import.meta.url).pathname;
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!['node_modules', '.git', 'test', 'www', 'android', 'ios', 'docs'].includes(entry.name)) walk(full);
      } else if (/\.(js|html)$/.test(entry.name)) {
        const rel = full.slice(root.length);
        if (rel === 'supabase-client.js' || rel === 'server.js' || rel === 'src/shared/server/static-assets.js') continue;
        const source = fs.readFileSync(full, 'utf8');
        if (/(?:from\s*|import\s*\(\s*)['"][^'"]*supabase-client\.js['"]/.test(source)) offenders.push(`${rel}: barrel import`);
        if (rel !== 'src/features/auth/auth-api.js' && /(?:from\s*|import\s*\(\s*)['"][^'"]*lib\/supabase\.js['"]/.test(source)) offenders.push(`${rel}: raw client import`);
      }
    }
  };
  walk(root.replace(/\/$/, ''));
  assert.deepEqual(offenders, [], `Phase 5B violations:\n${offenders.join('\n')}`);
});
