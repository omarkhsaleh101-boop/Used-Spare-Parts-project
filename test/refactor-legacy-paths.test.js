import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SRC_CLIENT_MODULES, PUBLIC_ROOT_FILES } from '../src/shared/server/static-assets.js';
import { guardSellerPage } from '../seller-auth-guard.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Modules moved by the feature-folder refactor (ab5278c). Browsers holding
// the pre-refactor service-worker cache still request these old paths; every
// one must keep resolving or gated pages die on a 404 import and spin on
// the auth loading gate forever.
const LEGACY_ROUTES = [
  '/admin-dashboard.js',
  '/admin-helpers.js',
  '/moderation-queue.js',
  '/platform-settings-ui.js',
  '/src/lib/supply-moderation.js',
  '/src/lib/cart-ui.js',
  '/bulk-inventory-actions.js',
  '/src/lib/bulk-photo-listing.js',
  '/src/lib/creation-wizard.js',
  '/csv-import.js',
  '/src/lib/favourite-sellers-ui.js',
  '/src/lib/handwritten-sheet-scanner.js',
  '/handwritten-sheet-ui.js',
  '/home-trusted-sellers.js',
  '/src/lib/photo-prefill.js',
  '/src/lib/photo-response-badge.js',
  '/src/lib/quick-import-presets.js',
  '/src/lib/seller-first-steps.js',
  '/src/lib/seller-location-map.js',
  '/src/lib/seller-onboarding-checklist.js',
  '/src/lib/seller-specialties.js',
  '/src/lib/workshop-trade.js',
  '/src/lib/saved-car-ui.js',
  '/src/lib/saved-car.js',
  '/src/lib/visual-diagrams.js',
  '/visual-finder-ui.js',
  // Phase 4C: orders modules moved to src/features/orders/
  '/custom-requests.js',
  '/order-date.js',
  '/order-notifications.js',
  '/order-number.js',
  '/order-pagination.js',
  '/src/lib/order-leads-shipping.js',
  '/src/lib/order-visual-proof.js',
  '/src/lib/ratings.js',
  // Phase 4D: listings modules moved to src/features/listings/
  '/product-detail-helpers.js',
  '/parts-search.js',
  '/parts-search-ui.js',
  '/search-bar-enhanced.js',
  '/src/lib/listing-data.js',
  '/src/lib/listing-library.js',
  '/src/lib/listing-query.js',
  '/src/lib/listing-top-filters.js',
  '/src/lib/product-card.js',
  '/src/lib/optional-price.js',
  '/src/lib/part-condition.js',
  '/src/lib/warranty-policy.js',
  '/src/lib/dummy-catalog.js',
  '/src/lib/nested-vehicle-search.js',
  '/src/lib/vehicle-catalog.js',
  '/src/lib/vehicle-combobox.js',
  // Phase 6A: shared modules moved to src/shared/ui/ and src/shared/lib/
  '/skeleton-loaders.js',
  '/camera-capture.js',
  '/year-field.js',
  '/seller-app-install.js',
  '/src/lib/part-placeholders.js',
  '/client-cache.js',
  '/error-reporting-client.js',
  '/media-storage.js',
  '/src/lib/image-compress.js',
  '/capacitor-init.js',
  '/network-guards.js',
  '/limits-and-guards.js',
  '/buyer-navigation.js',
  '/seller-locale.js',
  // Phase 6B: core shared modules moved to src/shared/lib/
  '/api-client.js',
  '/html-utils.js',
  '/product-categories.js',
  '/src/lib/supabase.js'
];

test('legacy pre-refactor module paths still resolve to real files', () => {
  const byRoute = new Map(SRC_CLIENT_MODULES.map((mod) => [mod.route, mod]));
  for (const route of LEGACY_ROUTES) {
    const mod = byRoute.get(route);
    assert.ok(mod, `${route} must stay allowlisted as a legacy alias`);
    const filePath = path.join(root, ...mod.pathSegments);
    assert.ok(fs.existsSync(filePath), `${route} -> ${mod.pathSegments.join('/')} must exist`);
  }
});

test('every allowlisted client module and root file exists on disk', () => {
  for (const mod of SRC_CLIENT_MODULES) {
    assert.ok(
      fs.existsSync(path.join(root, ...mod.pathSegments)),
      `${mod.route} -> ${mod.pathSegments.join('/')} missing`
    );
  }
  for (const fileName of PUBLIC_ROOT_FILES) {
    assert.ok(fs.existsSync(path.join(root, fileName)), `/${fileName} missing`);
  }
});

test('no page references a stale pre-refactor module path', () => {
  const pageDirs = fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const served = new Set([
    ...SRC_CLIENT_MODULES.map((mod) => mod.route),
    ...PUBLIC_ROOT_FILES.map((fileName) => `/${fileName}`)
  ]);
  for (const dir of pageDirs) {
    const htmlPath = path.join(root, dir, 'code.html');
    if (!fs.existsSync(htmlPath)) continue;
    const html = fs.readFileSync(htmlPath, 'utf8');
    for (const match of html.matchAll(/(?:from\s+|src=)["'](\/[^"']+\.js)["']/g)) {
      const route = match[1].split('?')[0];
      assert.ok(served.has(route), `${dir}/code.html references unserved ${route}`);
    }
  }
});

test('seller auth gate times out into error + retry instead of spinning forever', async () => {
  const message = { textContent: 'جارٍ التحقق من حساب التاجر...' };
  const appended = [];
  const gate = {
    dataset: {},
    setAttribute() {},
    classList: { toggle() {} },
    querySelector(selector) {
      if (selector === 'p') return message;
      return null;
    },
    appendChild(node) {
      appended.push(node);
    }
  };
  const doc = {
    documentElement: { dataset: {} },
    getElementById: (id) => (id === 'seller-auth-gate' ? gate : null),
    createElement: () => ({
      dataset: {},
      addEventListener() {}
    })
  };
  guardSellerPage({
    auth: {},
    // Auth callback never fires (hung session refresh / dead module graph).
    onAuthStateChanged: () => () => {},
    authTimeoutMs: 10,
    doc,
    loc: { pathname: '/seller_account', search: '', hash: '', replace() {}, reload() {} },
    storage: null
  });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(gate.dataset.sellerAuthTimeout, 'true');
  assert.match(message.textContent, /حاول تاني/);
  assert.equal(appended.length, 1);
  assert.equal(appended[0].textContent, 'حاول تاني');
});

test('seller auth gate does not time out when auth resolves promptly', async () => {
  const gate = {
    dataset: {},
    setAttribute() {},
    classList: { toggle() {} },
    querySelector: () => null,
    appendChild() {
      throw new Error('retry must not be appended');
    }
  };
  const doc = {
    documentElement: { dataset: {} },
    getElementById: (id) => (id === 'seller-auth-gate' ? gate : null),
    createElement: () => ({ dataset: {}, addEventListener() {} })
  };
  let authorized = null;
  guardSellerPage({
    auth: {},
    onAuthStateChanged: (_auth, onNext) => {
      onNext({ uid: 'seller-1', email: '1012345678@phone-login.souqalasli.com', isAnonymous: false });
      return () => {};
    },
    onAuthorized: (user) => {
      authorized = user;
    },
    authTimeoutMs: 10,
    doc,
    loc: { pathname: '/seller_account', search: '', hash: '', replace() {}, reload() {} },
    storage: null
  });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(authorized?.uid, 'seller-1');
  assert.equal(gate.dataset.sellerAuthTimeout, undefined);
  assert.equal(doc.documentElement.dataset.sellerAuthState, 'authorized');
});
