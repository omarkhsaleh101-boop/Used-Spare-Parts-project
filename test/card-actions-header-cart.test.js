import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderMarketplaceProductCard } from '../src/features/listings/product-card.js';

const read = (rel) => readFile(new URL(rel, import.meta.url), 'utf8');

const item = {
  id: 'listing-1',
  partName: 'دينامو النترا',
  make: 'hyundai',
  model: 'elantra',
  year: '2018',
  price: 2500,
  sellerId: '11111111-1111-4111-8111-111111111111',
  sellerName: 'تاجر الأصلي',
  photoUrls: []
};

test('card actions: two-row grid so cart/compare labels never squeeze or clip', () => {
  const html = renderMarketplaceProductCard(item);
  // Row 1: favourite + share icon buttons (44px) + compare taking the rest.
  // Row 2: add-to-cart spanning the full pricing-column width.
  assert.match(html, /grid grid-cols-\[44px_44px_minmax\(0,1fr\)\][^"]*" data-card-actions/);
  assert.match(html, /data-add-to-cart[^>]*class="[^"]*col-span-3 w-full/);
  assert.match(html, /ضيف للسلة/);
  assert.match(html, /مقارنة/);
  // Compare comes before the full-width cart row in DOM order.
  assert.ok(html.indexOf('data-compare-toggle') < html.indexOf('data-add-to-cart'));
  // Every action keeps a >=44px tap target.
  const actions = html.slice(html.indexOf('data-card-actions'));
  for (const hook of ['data-favourite-toggle', 'data-share-listing', 'data-compare-toggle', 'data-add-to-cart']) {
    const tag = actions.slice(actions.indexOf(hook), actions.indexOf('>', actions.indexOf(hook)));
    assert.match(tag, /min-h-\[44px\]/, `${hook} keeps 44px tap target`);
  }
  // The old single-row flex that truncated labels is gone.
  assert.doesNotMatch(html, /flex items-center gap-1\.5 mt-2\.5" data-card-actions/);
});

test('card CTA hierarchy: طلب شراء is black primary, ضيف للسلة secondary outline', () => {
  const html = renderMarketplaceProductCard(item);
  // Order request: full-width black filled primary, before the actions grid.
  const orderTag = html.slice(html.indexOf('data-order-cta'), html.indexOf('>', html.indexOf('data-order-cta')));
  assert.match(orderTag, /data-cta-primary/);
  assert.match(orderTag, /w-full/);
  assert.match(orderTag, /bg-black/);
  assert.match(orderTag, /text-white/);
  assert.match(orderTag, /min-h-\[48px\]/);
  assert.match(html, /طلب شراء/);
  assert.ok(html.indexOf('data-order-cta') < html.indexOf('data-card-actions'));
  // Add to cart: secondary outline, never black-filled.
  const cartTag = html.slice(html.indexOf('data-add-to-cart'), html.indexOf('>', html.indexOf('data-add-to-cart')));
  assert.match(cartTag, /data-cta-secondary/);
  assert.match(cartTag, /bg-white/);
  assert.doesNotMatch(cartTag, /bg-black|bg-\[#0F172A\]|text-white/);
});

test('header cart slot present on buyer-facing pages and cart mounted', async () => {
  const pages = {
    home: '../home_page/code.html',
    listing: '../listing_page/code.html',
    detail: '../product_info_page/code.html',
    sellers: '../sellers_page/code.html',
    profile: '../seller_profile/code.html',
    buyer: '../buyer_account/code.html'
  };
  for (const [name, rel] of Object.entries(pages)) {
    let html = await read(rel);
    if (name === 'listing') html += `\n${await read('../src/features/listings/listing-page.page.js')}`;
    if (name === 'detail') html += `\n${await read('../src/features/listings/product-info.page.js')}`;
    assert.match(html, /data-cart-header-slot/, `${name} header has cart slot`);
    assert.match(html, /mountCart/, `${name} mounts cart`);
    // Slot lives inside the header, before the mobile auth controls.
    assert.ok(html.indexOf('data-cart-header-slot') < html.indexOf('</header>'), `${name} slot in header`);
  }
});

test('cart-ui renders header button with live count badge', async () => {
  const src = await read('../src/features/cart/cart-ui.js');
  assert.match(src, /data-cart-header-slot/);
  assert.match(src, /data-cart-header-btn/);
  assert.match(src, /data-cart-header-count/);
  assert.match(src, /badge\.textContent = String\(totals\.itemCount\)/);
  assert.match(src, /btn\.addEventListener\('click', open\)/);
  // Cross-tab cart changes refresh the badge too.
  assert.match(src, /addEventListener\('storage'/);
});

test('service worker cache bumped for card/header assets', async () => {
  const sw = await read('../sw.js');
  assert.match(sw, /seller-app-shell-v181/);
  assert.match(sw, /'\/src\/features\/cart\/cart-ui\.js'/);
  assert.match(sw, /'\/src\/features\/visual-finder\/visual-finder-ui\.js'/);
  assert.match(sw, /'\/src\/features\/visual-finder\/visual-diagrams\.js'/);
  assert.match(sw, /'\/src\/features\/visual-finder\/saved-car\.js'/);
  assert.match(sw, /'\/src\/features\/visual-finder\/saved-car-ui\.js'/);
  assert.match(sw, /'\/src\/features\/seller\/favourite-sellers-ui\.js'/);
  assert.match(sw, /'\/src\/features\/seller\/workshop-trade\.js'/);
  assert.match(sw, /'\/src\/features\/orders\/order-proof\.page\.js'/);
  assert.match(sw, /'\/src\/features\/orders\/order-capture\.page\.js'/);
  assert.match(sw, /'\/src\/features\/seller\/seller-bulk-photo\.page\.js'/);
  assert.match(sw, /'\/src\/features\/seller\/seller-product-creation\.page\.js'/);
  assert.match(sw, /'\/src\/features\/seller\/seller-product-import\.page\.js'/);
  assert.match(sw, /'\/src\/features\/seller\/dashboard\/index\.js'/);
  assert.match(sw, /'\/src\/features\/seller\/dashboard\/first-steps\.js'/);
  assert.match(sw, /'\/src\/features\/seller\/dashboard\/manual-order-modal\.js'/);
  assert.match(sw, /'\/src\/features\/seller\/dashboard\/visual-proof-dialog\.js'/);
  assert.match(sw, /'\/src\/features\/seller\/dashboard\/orders-tab\.js'/);
  assert.match(sw, /'\/src\/features\/seller\/dashboard\/inventory-table\.js'/);
  assert.match(sw, /'\/src\/features\/listings\/listing-page\.page\.js'/);
  assert.match(sw, /'\/src\/features\/listings\/product-info\.page\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/admin-dashboard\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/admin-helpers\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/custom-requests\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/listings-upload\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/moderation-queue\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/moderation-queue-tab\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/platform-settings-ui\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/reviews\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/settings\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/shipping\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/supply-moderation\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/supply-moderation-tab\.js'/);
  assert.match(sw, /'\/src\/features\/admin\/users-and-team\.js'/);
});

test('cart remove is an X icon button, no «شيلها» text CTA', async () => {
  const src = await read('../src/features/cart/cart-ui.js');
  assert.doesNotMatch(src, /شيلها/);
  assert.match(src, /data-cart-remove="\$\{esc\(item\.listingId\)\}" aria-label="شيل القطعة من السلة"/);
  assert.match(src, /data-cart-remove[\s\S]{0,600}min-h-\[44px\] min-w-\[44px\][\s\S]{0,300}>close</);
});

test('cart checkout is login-gated: guest CTA, buyer only asked missing details', async () => {
  const src = await read('../src/features/cart/cart-ui.js');
  // Guest: login/register CTA with returnTo back to the cart, no details form.
  assert.match(src, /id="souq-cart-guest"/);
  assert.match(src, /souq-cart-login/);
  assert.match(src, /mode=register&returnTo=/);
  assert.match(src, /#cart/);
  assert.match(src, /isAuthenticatedBuyerUser\(auth\.currentUser\)/);
  // Buyer: name/phone from account, inputs only when missing, governorate asked.
  assert.match(src, /id="souq-cart-buyer-summary"/);
  assert.match(src, /souq-cart-name-field'\)\.classList\.toggle\('hidden', name\.length >= 2\)/);
  assert.match(src, /محافظة التوصيل/);
  // Server contract stays: orders require a logged-in buyer.
  const ordersRouter = await read('../src/features/orders/server/orders.routes.js');
  assert.match(ordersRouter, /يجب تسجيل الدخول بحساب المشتري لإرسال طلب الشراء/);
});

test('verified badge «تاجر موثق» is green wherever it appears', async () => {
  const trusted = await read('../src/features/seller/home-trusted-sellers.js');
  assert.match(trusted, /data-verified-seller-badge class="[^"]*text-emerald-700[^"]*">[\s\S]*?تاجر موثق/);
  assert.doesNotMatch(trusted, /text-on-tertiary-container font-bold">[\s\S]{0,120}تاجر موثق/);
  for (const rel of ['../sellers_page/code.html', '../seller_profile/code.html', '../product_info_page/code.html', '../seller_dashboard/code.html', '../buyer_account/code.html', '../seller_product_creation/code.html']) {
    const src = await read(rel);
    assert.match(src, /text-emerald-700/, `${rel} verified badge green`);
  }
  const card = renderMarketplaceProductCard({ ...item, sellerIsVerified: true });
  assert.match(card, /data-verified-seller-badge class="[^"]*text-\[#15803D\]/);
});

test('low-stock setting + alerts live in seller profile settings, dashboard badge/link only', async () => {
  const account = await read('../seller_account/code.html');
  assert.match(account, /id="seller-low-stock-settings"[\s\S]*?تنبيهات قرب النفاد/);
  assert.match(account, /id="low-stock-threshold"/);
  assert.match(account, /id="low-stock-list"/);
  assert.match(account, /saveLowStockThreshold\(value\)/);
  assert.match(account, /findLowStockListings\(lowStockListings, lowStockThreshold\)/);
  // Inside the profile details form, before the save button.
  assert.ok(account.indexOf('seller-low-stock-settings') > account.indexOf('id="seller-profile-form"'));
  assert.ok(account.indexOf('seller-low-stock-settings') < account.indexOf('id="seller-profile-save"'));
  const dashboard = await read('../seller_dashboard/code.html');
  assert.match(dashboard, /href="\/seller_account#seller-low-stock-settings"/);
  assert.match(dashboard, /id="low-stock-badge"/);
  assert.doesNotMatch(dashboard, /id="low-stock-threshold"|id="low-stock-list"|id="low-stock-save"/);
});

test('low-stock alerts are linked to the inventory-management toggle', async () => {
  const account = await read('../seller_account/code.html');
  // Section sits inside the same settings group, directly under the toggle.
  const toggleAt = account.indexOf('id="seller-profile-track-inventory"');
  const sectionAt = account.indexOf('id="seller-low-stock-settings"');
  assert.ok(toggleAt > -1 && sectionAt > toggleAt, 'low-stock section under inventory toggle');
  assert.ok(sectionAt - toggleAt < 2000, 'low-stock section visually grouped with toggle');
  // Off: hint shown, controls hidden/disabled, no alerts computed.
  assert.match(account, /id="low-stock-disabled-hint"[^>]*>فعّل إدارة المخزون عشان توصلك تنبيهات قرب النفاد\./);
  assert.match(account, /id="low-stock-controls"/);
  assert.match(account, /function inventoryTrackingEnabled\(\)/);
  assert.match(account, /getElementById\("low-stock-controls"\)\?\.classList\.toggle\("hidden", !enabled\)/);
  assert.match(account, /getElementById\("low-stock-disabled-hint"\)\?\.classList\.toggle\("hidden", enabled\)/);
  assert.match(account, /input\.disabled = !enabled/);
  assert.match(account, /saveBtn\.disabled = !enabled/);
  // Immediate update on toggle change; threshold preserved (never reset).
  assert.match(account, /getElementById\("seller-profile-track-inventory"\)\?\.addEventListener\("change", renderLowStockAlerts\)/);
  assert.doesNotMatch(account, /lowStockThreshold\s*=\s*normalizeLowStockThreshold\(null\)[\s\S]{0,200}inventoryTrackingEnabled/);
  // Save is guarded while inventory management is off.
  assert.match(account, /if \(!inventoryTrackingEnabled\(\)\) return;/);

  const dashboard = `${await read('../seller_dashboard/code.html')}\n${await read('../src/features/seller/dashboard/index.js')}\n${await read('../src/features/seller/dashboard/inventory-table.js')}`;
  // Dashboard strip/badge respect the same toggle, updated via apply mode.
  assert.match(dashboard, /id="seller-low-stock" class="hidden /);
  assert.match(dashboard, /section\.classList\.toggle\('hidden',!state\.sellerTrackInventory\)/);
  assert.match(dashboard, /if\(!state\.sellerTrackInventory\)\{ if\(badge\) badge\.classList\.add\('hidden'\); return; \}/);
  const applyAt = dashboard.indexOf('function applyInventoryTrackingMode');
  assert.match(dashboard.slice(applyAt, applyAt + 700), /renderLowStockAlerts\(\)/);
});
