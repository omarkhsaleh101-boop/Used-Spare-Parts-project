import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DEFAULT_PAGE_SIZE_OPTIONS,
  getOrderPage,
  getPageRange,
  parsePageParam,
  parsePageSizeParam,
  buildPaginationSummary,
  renderPaginationControls
} from '../src/features/orders/order-pagination.js';

test('order pagination handles empty, single, and multiple pages', () => {
  assert.deepEqual(getOrderPage(0, 1), { page: 1, pageCount: 1, start: 0, end: 0 });
  assert.deepEqual(getOrderPage(10, 1), { page: 1, pageCount: 1, start: 0, end: 10 });
  assert.deepEqual(getOrderPage(21, 2), { page: 2, pageCount: 3, start: 10, end: 20 });
  assert.deepEqual(getOrderPage(21, 3), { page: 3, pageCount: 3, start: 20, end: 21 });
});

test('order pagination clamps to available pages when orders change', () => {
  assert.deepEqual(getOrderPage(11, 3), { page: 2, pageCount: 2, start: 10, end: 11 });
  assert.deepEqual(getOrderPage(1, 0), { page: 1, pageCount: 1, start: 0, end: 1 });
});

test('getPageRange returns full range for small page counts and compact ellipsis for large counts', () => {
  assert.deepEqual(getPageRange(1, 1), [1]);
  assert.deepEqual(getPageRange(2, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(getPageRange(1, 12), [1, 2, 'ellipsis', 12]);
  assert.deepEqual(getPageRange(6, 12), [1, 'ellipsis', 5, 6, 7, 'ellipsis', 12]);
  assert.deepEqual(getPageRange(12, 12), [1, 'ellipsis', 11, 12]);
});

test('parsePageParam and parsePageSizeParam safely parse query params and enforce allowed sizes', () => {
  assert.deepEqual([...DEFAULT_PAGE_SIZE_OPTIONS], [10, 25, 50, 100]);
  assert.equal(parsePageParam(''), 1);
  assert.equal(parsePageParam('?page=3'), 3);
  assert.equal(parsePageParam('?make=toyota&page=5&q=rack'), 5);
  assert.equal(parsePageParam('?page=-2'), 1);
  assert.equal(parsePageParam('?page=abc'), 1);

  assert.equal(parsePageSizeParam(''), 10);
  assert.equal(parsePageSizeParam('?perPage=25'), 25);
  assert.equal(parsePageSizeParam('?page=2&perPage=100'), 100);
  assert.equal(parsePageSizeParam('?perPage=50'), 50);
  assert.equal(parsePageSizeParam('?perPage=999'), 10);
  assert.equal(parsePageSizeParam('?perPage=abc', DEFAULT_PAGE_SIZE_OPTIONS, 25), 25);
});

test('buildPaginationSummary formats Arabic and English summaries cleanly', () => {
  assert.equal(
    buildPaginationSummary({ page: 2, pageCount: 4, start: 10, end: 20, total: 35, lang: 'ar', itemLabelAr: 'قطعة' }),
    'الصفحة 2 من 4 · عرض 11–20 من 35 قطعة'
  );
  assert.equal(
    buildPaginationSummary({ page: 2, pageCount: 4, start: 10, end: 20, total: 35, lang: 'en', itemLabelEn: 'parts' }),
    'Page 2 of 4 · Showing 11–20 of 35 parts'
  );
  assert.equal(buildPaginationSummary({ page: 1, pageCount: 1, start: 0, end: 0, total: 0 }), '');
});

test('renderPaginationControls renders 10/25/50/100 size selector, numbered controls, and delegates events once', () => {
  const hiddenStates = [];
  let clickListener = null;
  let changeListener = null;
  let clickAttachCount = 0;
  let changeAttachCount = 0;
  const container = {
    innerHTML: '',
    classList: {
      toggle(cls, force) {
        if (cls === 'hidden') hiddenStates.push(force);
      }
    },
    addEventListener(event, fn) {
      if (event === 'click') {
        clickAttachCount += 1;
        clickListener = fn;
      }
      if (event === 'change') {
        changeAttachCount += 1;
        changeListener = fn;
      }
    }
  };

  // Single page without size control stays hidden
  const single = renderPaginationControls(container, { total: 8, page: 1, pageSize: 10, lang: 'ar' });
  assert.deepEqual(single, { page: 1, pageCount: 1, start: 0, end: 8 });
  assert.equal(hiddenStates.at(-1), true);
  assert.equal(container.innerHTML, '');

  // Single page WITH size control stays visible so user can still switch 10/25/50/100, while omitting Prev/Next nav
  const selectedSizes = [];
  const singleWithSize = renderPaginationControls(container, {
    total: 8,
    page: 1,
    pageSize: 25,
    pageSizeOptions: DEFAULT_PAGE_SIZE_OPTIONS,
    pageSizeSelectId: 'test-size-select',
    lang: 'ar',
    onPageSizeChange: nextSize => selectedSizes.push(nextSize)
  });
  assert.deepEqual(singleWithSize, { page: 1, pageCount: 1, start: 0, end: 8 });
  assert.equal(hiddenStates.at(-1), false);
  assert.ok(container.innerHTML.includes('id="test-size-select"'));
  assert.ok(container.innerHTML.includes('<option value="10">10</option>'));
  assert.ok(container.innerHTML.includes('<option value="25" selected>25</option>'));
  assert.ok(container.innerHTML.includes('<option value="50">50</option>'));
  assert.ok(container.innerHTML.includes('<option value="100">100</option>'));
  assert.ok(!container.innerHTML.includes('<nav'));

  // Multi-page renders both size selector and numbered navigation controls
  const visitedPages = [];
  const multi = renderPaginationControls(container, {
    total: 35,
    page: 2,
    pageSize: 10,
    pageSizeOptions: DEFAULT_PAGE_SIZE_OPTIONS,
    pageSizeSelectId: 'listings-page-size',
    lang: 'ar',
    itemLabelAr: 'قطعة',
    summaryId: 'listings-page-summary',
    prevId: 'listings-previous',
    nextId: 'listings-next',
    onPageChange: nextPage => visitedPages.push(nextPage),
    onPageSizeChange: nextSize => selectedSizes.push(nextSize)
  });

  assert.deepEqual(multi, { page: 2, pageCount: 4, start: 10, end: 20 });
  assert.equal(hiddenStates.at(-1), false);
  assert.ok(container.innerHTML.includes('id="listings-page-summary"'));
  assert.ok(container.innerHTML.includes('id="listings-previous"'));
  assert.ok(container.innerHTML.includes('id="listings-next"'));
  assert.ok(container.innerHTML.includes('id="listings-page-size"'));
  assert.ok(container.innerHTML.includes('aria-current="page"'));
  assert.ok(container.innerHTML.includes('data-pagination-page="3"'));

  // Re-rendering updates callbacks without attaching duplicate listeners
  renderPaginationControls(container, {
    total: 35,
    page: 2,
    pageSize: 10,
    pageSizeOptions: DEFAULT_PAGE_SIZE_OPTIONS,
    onPageChange: nextPage => visitedPages.push(nextPage * 10),
    onPageSizeChange: nextSize => selectedSizes.push(nextSize)
  });
  assert.equal(clickAttachCount, 1);
  assert.equal(changeAttachCount, 1);

  clickListener({
    target: {
      closest: () => ({
        disabled: false,
        getAttribute: () => '3'
      })
    }
  });
  assert.deepEqual(visitedPages, [30]);

  changeListener({
    target: {
      closest: () => ({
        disabled: false,
        value: '50'
      })
    }
  });
  assert.deepEqual(selectedSizes, [50]);
});

test('all listing pages across the app wire pagination and page-size controls cleanly (marketplace 24/48/96)', async () => {
  const [listingHtml, dashboardHtml, buyerHtml, importHtml] = await Promise.all([
    Promise.all([readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n')),
    Promise.all([
      readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/dashboard/index.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/dashboard/orders-tab.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/dashboard/inventory-table.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n')),
    readFile(new URL('../buyer_account/code.html', import.meta.url), 'utf8'),
    Promise.all([
      readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n'))
  ]);

  // 1. Marketplace listings page
  assert.match(listingHtml, /id="listings-pagination"/);
  assert.match(listingHtml, /id="listings-results-bar"/);
  assert.match(listingHtml, /LISTINGS_PAGE_SIZE\s*=\s*24/);
  assert.match(listingHtml, /renderPaginationControls/);
  assert.match(listingHtml, /parsePageParam/);
  assert.match(listingHtml, /parsePageSizeParam/);
  assert.match(listingHtml, /LISTING_PAGE_SIZE_OPTIONS\s*=\s*\[24, 48, 96\]/);
  assert.match(listingHtml, /pageSizeSelectId:\s*["']listings-page-size["']/);
  assert.match(listingHtml, /onPageSizeChange:/);

  // 2. Seller dashboard (orders + inventory)
  assert.match(dashboardHtml, /id="orders-pagination"/);
  assert.match(dashboardHtml, /id="inventory-pagination"/);
  assert.match(dashboardHtml, /INVENTORY_PAGE_SIZE\s*=\s*25/);
  assert.match(dashboardHtml, /renderPaginationControls/);
  assert.match(dashboardHtml, /DEFAULT_PAGE_SIZE_OPTIONS/);
  assert.match(dashboardHtml, /pageSizeSelectId:\s*['"]orders-page-size['"]/);
  assert.match(dashboardHtml, /pageSizeSelectId:\s*['"]inventory-page-size['"]/);

  // 3. Buyer account orders list
  assert.match(buyerHtml, /id="buyer-orders-pagination"/);
  assert.match(buyerHtml, /BUYER_ORDERS_PAGE_SIZE\s*=\s*10/);
  assert.match(buyerHtml, /renderPaginationControls/);
  assert.match(buyerHtml, /DEFAULT_PAGE_SIZE_OPTIONS/);
  assert.match(buyerHtml, /pageSizeSelectId:\s*["']buyer-orders-page-size["']/);
  assert.match(buyerHtml, /onPageSizeChange:/);

  // 4. Seller bulk import staging preview table
  assert.match(importHtml, /id="staging-pagination"/);
  assert.match(importHtml, /STAGING_PAGE_SIZE\s*=\s*25/);
  assert.match(importHtml, /renderPaginationControls/);
  assert.match(importHtml, /DEFAULT_PAGE_SIZE_OPTIONS/);
  assert.match(importHtml, /pageSizeSelectId:\s*['"]staging-page-size['"]/);
  assert.match(importHtml, /onPageSizeChange:/);
});
