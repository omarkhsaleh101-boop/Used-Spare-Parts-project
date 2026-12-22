import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();

const CANONICAL_PAGES = [
  'home_page/code.html',
  'listing_page/code.html',
  'product_info_page/code.html',
  'seller_dashboard/code.html',
  'seller_product_creation/code.html',
  'seller_product_import/code.html',
  'login/code.html',
  'buyer_account/code.html',
  'seller_account/code.html',
  'account_access/code.html',
  'visual_finder/code.html',
  'sellers_page/code.html',
  'seller_profile/code.html',
  'order_capture/code.html',
  'order_proof/code.html',
];

async function readText(relPath) {
  return fs.readFile(path.join(ROOT, relPath), 'utf8');
}

test('every canonical page runs a synchronous locale boot script in <head> before <body>', async () => {
  for (const page of CANONICAL_PAGES) {
    const html = await readText(page);
    const headEnd = html.indexOf('</head>');
    assert.ok(headEnd !== -1, `${page} must have a closing </head>`);
    const head = html.slice(0, headEnd);
    assert.ok(
      /seller-locale-cloak/.test(head) || /data-locale-boot/.test(head),
      `${page} must install the sync locale boot script (cloak/data-locale-boot) inside <head>`
    );
    assert.ok(
      /new URLSearchParams\(location\.search\)/.test(head) || /localStorage\.getItem\('seller-app-language'\)/.test(head),
      `${page} boot script must read language from URL param or localStorage`
    );
    assert.ok(
      /html\.dir\s*=/.test(head) || /document\.documentElement\.dir\s*=/.test(head),
      `${page} boot script must set document direction synchronously`
    );
  }
});

test('seller-locale.js respects the boot-applied document lang instead of forcing Arabic', async () => {
  const localeJs = await readText('src/shared/lib/seller-locale.js');
  assert.match(
    localeJs,
    /document\.documentElement\.lang\s*\|\|/,
    'seller-locale.js must read document.documentElement.lang (set by boot) as the language source'
  );
  assert.match(localeJs, /data-locale-applied/, 'seller-locale.js must mark data-locale-applied when English is applied');
});

test('boot script releases the locale cloak once English is applied (or after a 150ms fallback)', async () => {
  for (const page of CANONICAL_PAGES) {
    const html = await readText(page);
    const headEnd = html.indexOf('</head>');
    const head = html.slice(0, headEnd);
    assert.ok(
      /seller-locale-cloak/.test(head),
      `${page} head must install the seller-locale-cloak style`
    );
    assert.ok(
      /cloak\.remove\(\)/.test(head) || /document\.body\.style\.visibility\s*=\s*''/.test(head),
      `${page} boot script must release the cloak and restore body visibility`
    );
    assert.ok(
      /Date\.now\(\)\s*-\s*start\s*>=\s*150/.test(head),
      `${page} boot script must enforce a max ~150ms fallback before releasing the cloak`
    );
  }
});

test('service worker CACHE_NAME is bumped so fixed assets load immediately', async () => {
  const swJs = await readText('sw.js');
  const match = swJs.match(/CACHE_NAME\s*=\s*'seller-app-shell-v(\d+)'/);
  assert.ok(match && Number(match[1]) >= 138, 'sw.js must bump CACHE_NAME to at least v138');
});

test('every canonical page includes PWA manifest, theme-color meta, and seller-app-install.js script', async () => {
  for (const page of CANONICAL_PAGES) {
    const html = await readText(page);
    assert.match(html, /href="\/seller-app\.webmanifest"/, `${page} must link /seller-app.webmanifest`);
    assert.match(html, /name="theme-color"/, `${page} must include theme-color meta`);
    assert.match(html, /seller-app-install\.js/, `${page} must include seller-app-install.js script`);
  }
});

