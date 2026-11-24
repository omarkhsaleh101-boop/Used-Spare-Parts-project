import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  getOrderPage,
  getPageRange,
  parsePageParam,
  buildPaginationSummary,
  renderPaginationControls
} from '../order-pagination.js';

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

test('parsePageParam safely parses valid positive page integers and falls back to 1', () => {
  assert.equal(parsePageParam(''), 1);
  assert.equal(parsePageParam('?page=3'), 3);
  assert.equal(parsePageParam('?make=toyota&page=5&q=rack'), 5);
  assert.equal(parsePageParam('?page=-2'), 1);
  assert.equal(parsePageParam('?page=abc'), 1);
});

test('buildPaginationSummary formats Arabic and English summaries cleanly', () => {
  assert.equal(
    buildPaginationSummary({ page: 2, pageCount: 4, start: 12, end: 24, total: 45, lang: 'ar', itemLabelAr: 'قطعة' }),
    'الصفحة 2 من 4 · عرض 13–24 من 45 قطعة'
  );
  assert.equal(
    buildPaginationSummary({ page: 2, pageCount: 4, start: 12, end: 24, total: 45, lang: 'en', itemLabelEn: 'parts' }),
    'Page 2 of 4 · Showing 13–24 of 45 parts'
  );
  assert.equal(buildPaginationSummary({ page: 1, pageCount: 1, start: 0, end: 0, total: 0 }), '');
});

test('renderPaginationControls hides single-page bars, renders numbered controls, and delegates clicks once', () => {
  const hiddenStates = [];
  let clickListener = null;
  let listenerAttachCount = 0;
  const container = {
    innerHTML: '',
    classList: {
      toggle(cls, force) {
        if (cls === 'hidden') hiddenStates.push(force);
      }
    },
    addEventListener(event, fn) {
      if (event === 'click') {
        listenerAttachCount += 1;
        clickListener = fn;
      }
    }
  };

  // Single page stays hidden
  const single = renderPaginationControls(container, { total: 8, page: 1, pageSize: 12, lang: 'ar' });
  assert.deepEqual(single, { page: 1, pageCount: 1, start: 0, end: 8 });
  assert.equal(hiddenStates.at(-1), true);
  assert.equal(container.innerHTML, '');

  // Multi-page renders controls and invokes onPageChange cleanly
  const visitedPages = [];
  const multi = renderPaginationControls(container, {
    total: 35,
    page: 2,
    pageSize: 12,
    lang: 'ar',
    itemLabelAr: 'قطعة',
    summaryId: 'listings-page-summary',
    prevId: 'listings-previous',
    nextId: 'listings-next',
    onPageChange: nextPage => visitedPages.push(nextPage)
  });

  assert.deepEqual(multi, { page: 2, pageCount: 3, start: 12, end: 24 });
  assert.equal(hiddenStates.at(-1), false);
  assert.ok(container.innerHTML.includes('id="listings-page-summary"'));
  assert.ok(container.innerHTML.includes('id="listings-previous"'));
  assert.ok(container.innerHTML.includes('id="listings-next"'));
  assert.ok(container.innerHTML.includes('aria-current="page"'));
  assert.ok(container.innerHTML.includes('data-pagination-page="3"'));

  // Re-rendering updates callback without attaching duplicate listeners
  renderPaginationControls(container, {
    total: 35,
    page: 2,
    pageSize: 12,
    onPageChange: nextPage => visitedPages.push(nextPage * 10)
  });
  assert.equal(listenerAttachCount, 1);

  clickListener({
    target: {
      closest: () => ({
        disabled: false,
        getAttribute: () => '3'
      })
    }
  });
  assert.deepEqual(visitedPages, [30]);
});

test('all listing pages across the app wire pagination controls cleanly', async () => {
  const [listingHtml, dashboardHtml, buyerHtml, importHtml] = await Promise.all([
    readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../buyer_account/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8')
  ]);

  // 1. Marketplace listings page
  assert.match(listingHtml, /id="listings-pagination"/);
  assert.match(listingHtml, /id="listings-results-bar"/);
  assert.match(listingHtml, /LISTINGS_PAGE_SIZE\s*=\s*12/);
  assert.match(listingHtml, /renderPaginationControls/);
  assert.match(listingHtml, /parsePageParam/);

  // 2. Seller dashboard (orders + inventory)
  assert.match(dashboardHtml, /id="orders-pagination"/);
  assert.match(dashboardHtml, /id="inventory-pagination"/);
  assert.match(dashboardHtml, /INVENTORY_PAGE_SIZE\s*=\s*25/);
  assert.match(dashboardHtml, /renderPaginationControls/);

  // 3. Buyer account orders list
  assert.match(buyerHtml, /id="buyer-orders-pagination"/);
  assert.match(buyerHtml, /BUYER_ORDERS_PAGE_SIZE\s*=\s*10/);
  assert.match(buyerHtml, /renderPaginationControls/);

  // 4. Seller bulk import staging preview table
  assert.match(importHtml, /id="staging-pagination"/);
  assert.match(importHtml, /STAGING_PAGE_SIZE\s*=\s*25/);
  assert.match(importHtml, /renderPaginationControls/);
});
