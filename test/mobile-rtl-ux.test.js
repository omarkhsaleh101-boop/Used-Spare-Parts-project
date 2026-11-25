import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();

const ALL_PAGES = [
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
];

async function readText(relPath) {
  return fs.readFile(path.join(ROOT, relPath), 'utf8');
}

test('all canonical pages enforce Arabic RTL document direction, viewport meta, and Arabic fonts', async () => {
  for (const page of ALL_PAGES) {
    const html = await readText(page);
    assert.match(html, /<html[^>]*\bdir="rtl"/i, `${page} must declare dir="rtl" on <html>`);
    assert.match(html, /<html[^>]*\blang="ar"/i, `${page} must declare lang="ar" on <html>`);
    assert.match(
      html,
      /<meta[^>]+(?:name="viewport"[^>]+width=device-width|width=device-width[^>]+name="viewport")/i,
      `${page} must declare responsive viewport meta tag`
    );
    assert.match(html, /family=Cairo/i, `${page} must load the Cairo Arabic font`);
    assert.match(html, /family=Tajawal/i, `${page} must load the Tajawal Arabic font`);
  }
});

test('seller-locale.js defines RTL/LTR icon mirroring, sidebar/dropdown flipping, tabular-nums, and compact EN/AR language toggle', async () => {
  const localeJs = await readText('seller-locale.js');
  assert.match(localeJs, /html\[dir="rtl"\]\s+\.rtl-mirror\s*\{\s*transform:\s*scaleX\(-1\);/i);
  assert.match(localeJs, /html\[dir="ltr"\]\s+\.ltr-mirror\s*\{\s*transform:\s*scaleX\(-1\);/i);
  assert.match(localeJs, /html\[dir="ltr"\]\s+#seller-sidebar/i);
  assert.match(localeJs, /html\[dir="ltr"\]\s+#add-part-dropdown-menu/i);
  assert.match(localeJs, /font-variant-numeric:\s*tabular-nums/i);
  assert.match(localeJs, /overflow-x:\s*clip/i);
  assert.match(localeJs, /h-8 min-w-\[34px\]/);
  assert.match(localeJs, /<span id="seller-language-label">EN<\/span>/);
  assert.doesNotMatch(localeJs, />translate<\/span>/);
});

test('home_page wires the mobile navigation menu and replaces window.alert with inline feedback', async () => {
  const html = await readText('home_page/code.html');
  assert.match(html, /id="home-mobile-menu-btn"/);
  assert.match(html, /id="home-mobile-menu"/);
  assert.match(html, /id="custom-request-feedback"/);
  assert.doesNotMatch(html, /\b(?:window\.)?alert\s*\(/, 'home_page must not use native alert()');
  assert.match(html, /id="custom-request-phone"[^>]*dir="ltr"/s);
});

test('listing_page provides a dedicated synced mobile search input and formatted LTR part/price readouts', async () => {
  const html = await readText('listing_page/code.html');
  assert.match(html, /id="mobile-search-form"/);
  assert.match(html, /id="mobile-search-input"/);
  assert.match(html, /tabular-nums/);
});

test('product_info_page and seller_dashboard constrain dialog modals to 90dvh with internal scroll', async () => {
  const productHtml = await readText('product_info_page/code.html');
  assert.match(productHtml, /id="buyer-order-modal"[^>]*max-h-\[90dvh\][^>]*overflow-y-auto/s);
  assert.match(productHtml, /id="buyer-order-success-modal"[^>]*max-h-\[90dvh\][^>]*overflow-y-auto/s);
  assert.match(productHtml, /id="buyer-order-contact"[^>]*dir="ltr"/s);

  const dashboardHtml = await readText('seller_dashboard/code.html');
  assert.match(dashboardHtml, /id="seller-order-confirmation"[^>]*max-h-\[90dvh\][^>]*overflow-y-auto/s);
});

test('seller dropdown menus clamp width within narrow mobile viewports', async () => {
  const sellerPages = [
    'seller_dashboard/code.html',
    'seller_product_creation/code.html',
    'seller_product_import/code.html',
  ];
  for (const page of sellerPages) {
    const html = await readText(page);
    assert.match(
      html,
      /id="add-part-dropdown-menu"[^>]*w-\[min\(18rem,calc\(100vw-2rem\)\)\]/s,
      `${page} must clamp #add-part-dropdown-menu width to viewport`
    );
  }
});

test('account and login phone fields enforce LTR input direction and tabular-nums', async () => {
  const checks = [
    ['login/code.html', 'identifier-input'],
    ['buyer_account/code.html', 'buyer-auth-phone'],
    ['buyer_account/code.html', 'buyer-profile-phone'],
    ['seller_account/code.html', 'seller-profile-phone'],
  ];
  for (const [page, id] of checks) {
    const html = await readText(page);
    const inputMatch = html.match(new RegExp(`<input[^>]*\\bid="${id}"[^>]*>`, 'i'));
    assert.ok(inputMatch, `${page} must contain input#${id}`);
    assert.match(inputMatch[0], /\bdir="ltr"/i, `${page} input#${id} must specify dir="ltr"`);
    assert.match(inputMatch[0], /\btabular-nums\b/, `${page} input#${id} must specify tabular-nums`);
  }
});

test('all pages prevent Material Symbols ligature text flash (FOUT) using display=block and icons-ready guard', async () => {
  for (const page of [...ALL_PAGES, 'index.html']) {
    const html = await readText(page);
    assert.doesNotMatch(
      html,
      /Material\+Symbols\+Outlined[^"']*display=swap/i,
      `${page} must not load Material Symbols with display=swap (causes raw ligature text flash)`
    );
    assert.match(
      html,
      /Material\+Symbols\+Outlined[^"']*display=block/i,
      `${page} must load Material Symbols with display=block`
    );
    assert.match(
      html,
      /html:not\(\.icons-ready\)\s+\.material-symbols-outlined/,
      `${page} must hide raw icon ligatures until Material Symbols font is loaded`
    );
    assert.match(
      html,
      /icons-ready/,
      `${page} must wire icons-ready class reveal after Material Symbols font loads`
    );
  }
});

