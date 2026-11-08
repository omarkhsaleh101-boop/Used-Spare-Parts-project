import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { app } from '../server.js';

test('application routes serve the canonical pages and shared assets', async t => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const routes = {
    '/': 'home_page/code.html',
    '/listing_page': 'listing_page/code.html',
    '/product_info_page': 'product_info_page/code.html',
    '/account_access': 'account_access/code.html',
    '/buyer_account': 'buyer_account/code.html',
    '/seller_account': 'seller_account/code.html',
    '/seller_dashboard': 'seller_dashboard/code.html',
    '/seller_dashboard?view=products': 'seller_dashboard/code.html',
    '/seller_orders': 'seller_dashboard/code.html',
    '/seller_orders/': 'seller_dashboard/code.html',
    '/seller_products': 'seller_dashboard/code.html',
    '/seller_products/': 'seller_dashboard/code.html',
    '/seller_product_creation': 'seller_product_creation/code.html',
    '/seller_product_import': 'seller_product_import/code.html',
    '/order-date.js': 'order-date.js',
    '/order-number.js': 'order-number.js',
    '/order-pagination.js': 'order-pagination.js',
    '/parts-search.js': 'parts-search.js',
    '/parts-search-ui.js': 'parts-search-ui.js',
    '/product-categories.js': 'product-categories.js',
    '/csv-import.js': 'csv-import.js',
    '/html-utils.js': 'html-utils.js'
  };
  for (const [route, file] of Object.entries(routes)) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(await response.text(), await readFile(new URL(`../${file}`, import.meta.url), 'utf8'), route);
  }

  for (const blockedRoute of ['/server.js', '/firestore.rules', '/package.json', '/firebase-blueprint.json', '/test/server.test.js']) {
    const response = await fetch(base + blockedRoute);
    assert.equal(response.status, 404, `expected 404 for ${blockedRoute}`);
  }
});
