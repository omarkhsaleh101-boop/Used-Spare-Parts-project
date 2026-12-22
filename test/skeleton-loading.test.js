import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  renderFormFieldsSkeleton,
  renderInventoryRowsSkeleton,
  renderListingCardsSkeleton,
  renderOrdersSkeleton
} from '../src/shared/ui/skeleton-loaders.js';

test('skeleton-loaders.js builds accessible, responsive Tailwind skeleton markup with bounded counts', () => {
  const listingsHtml = renderListingCardsSkeleton(3);
  assert.match(listingsHtml, /data-skeleton="listings"/);
  assert.match(listingsHtml, /role="status"/);
  assert.match(listingsHtml, /aria-busy="true"/);
  assert.equal((listingsHtml.match(/<article\b/g) || []).length, 3);
  assert.equal((renderListingCardsSkeleton(99).match(/<article\b/g) || []).length, 10);
  assert.equal((renderListingCardsSkeleton(0).match(/<article\b/g) || []).length, 3);

  const buyerOrders = renderOrdersSkeleton(2, 'buyer');
  assert.match(buyerOrders, /data-skeleton="orders-buyer"/);
  assert.match(buyerOrders, /block md:hidden/);
  assert.match(buyerOrders, /hidden md:block/);
  assert.match(buyerOrders, /bg-slate-200/);

  const sellerOrders = renderOrdersSkeleton(2, 'seller');
  assert.match(sellerOrders, /data-skeleton="orders-seller"/);
  assert.match(sellerOrders, /bg-surface-container-high/);

  const inventoryRows = renderInventoryRowsSkeleton(4);
  assert.equal((inventoryRows.match(/data-skeleton="inventory-row"/g) || []).length, 4);
  assert.match(inventoryRows, /animate-pulse/);

  const formFields = renderFormFieldsSkeleton(5);
  assert.match(formFields, /data-skeleton="form-fields"/);
  assert.match(formFields, /animate-pulse/);
});

test('listing_page renders responsive card skeletons instead of a blocking spinner', async () => {
  const html = `${await readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')}`;
  assert.match(html, /id="listings-container"[^>]*aria-busy="true"/);
  assert.match(html, /data-skeleton="listings"/);
  assert.match(html, /animate-pulse/);
  assert.doesNotMatch(html, /animate-spin/);
  assert.doesNotMatch(html, /قاعدة بيانات Firebase/);
  assert.match(html, /container\.setAttribute\("aria-busy",\s*"false"\)/);
});

test('product_info_page shows instant skeleton when an ID param is present and clears it on load settle', async () => {
  const html = `${await readFile(new URL('../product_info_page/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/listings/product-info.page.js', import.meta.url), 'utf8')}`;
  assert.match(html, /document\.documentElement\.dataset\.detailLoading\s*=\s*"true"/);
  assert.match(html, /html\[data-detail-loading="true"\]\s+#detail-loading-skeleton/);
  assert.match(html, /html\[data-detail-loading="true"\]\s+#detail-real-content/);
  assert.match(html, /id="detail-loading-skeleton"[^>]*data-skeleton="product-detail"/);
  assert.match(html, /delete document\.documentElement\.dataset\.detailLoading/);
});

test('home_page and parts-search-ui provide non-blocking shimmer while vehicle options hydrate', async () => {
  const homeHtml = await readFile(new URL('../home_page/code.html', import.meta.url), 'utf8');
  const searchUiJs = await readFile(new URL('../src/features/listings/parts-search-ui.js', import.meta.url), 'utf8');
  assert.match(homeHtml, /data-nested-search-root[^>]*data-loading-select[^>]*animate-pulse/);
  assert.match(searchUiJs, /function setVehicleLoadingState\(isLoading\)/);
  assert.match(searchUiJs, /make\.classList\.toggle\('animate-pulse',\s*isLoading\)/);
  assert.match(searchUiJs, /setVehicleLoadingState\(false\)/);
});

test('buyer_account, seller_dashboard, and seller_account replace bare loading text and spinners with skeletons', async () => {
  const buyerHtml = await readFile(new URL('../buyer_account/code.html', import.meta.url), 'utf8');
  const sellerDashHtml = `${await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/dashboard/orders-tab.js', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/dashboard/inventory-table.js', import.meta.url), 'utf8')}`;
  const sellerAccountHtml = await readFile(new URL('../seller_account/code.html', import.meta.url), 'utf8');

  assert.match(buyerHtml, /data-skeleton="orders-buyer"/);
  assert.match(buyerHtml, /renderOrdersSkeleton\(3,\s*"buyer"\)/);

  assert.match(sellerDashHtml, /data-skeleton="orders-seller"/);
  assert.match(sellerDashHtml, /data-skeleton="inventory-row"/);
  assert.doesNotMatch(sellerDashHtml, /جاري تحميل قائمة المخزن والقطع من قاعدة بياناتك/);

  assert.match(sellerAccountHtml, /id="seller-profile-skeleton"[^>]*data-skeleton="seller-profile"/);
  assert.match(sellerAccountHtml, /profileSkeleton\.classList\.add\("hidden"\)/);
});
