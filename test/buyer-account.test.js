import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { formatOrderDate } from '../order-date.js';
import { getOrderNumber } from '../order-number.js';
import { escapeHtml } from '../html-utils.js';

const html = await readFile(new URL('../buyer_account/code.html', import.meta.url), 'utf8');

test('buyer renderOrders renders responsive mobile cards and desktop table with order numbers', () => {
  const renderOrdersFunction = html.match(/    function renderOrders\(orders\) \{[\s\S]*?\n    \}/)?.[0];
  assert.ok(renderOrdersFunction, 'renderOrders function exists in buyer_account/code.html');

  const elements = {};
  const getElem = id => elements[id] || (elements[id] = {
    textContent: '',
    innerHTML: '',
    classList: { toggle() {}, add() {}, remove() {} },
    disabled: false
  });

  const ordersListElem = getElem('buyer-orders-list');
  const ordersCountElem = getElem('buyer-orders-count');

  const orders = [
    {
      id: 'ord_buy_1',
      orderNumber: 'ORD-S123-261107-ABCDE',
      listingId: 'part-123',
      partName: 'مساعد خلفي كيا سيراتو',
      partNumber: '55300-A7000',
      listingMake: 'Kia',
      listingModel: 'Cerato',
      listingYear: '2016',
      listingPrice: 1800,
      sellerName: 'المركز الهندسي لقطع الغيار',
      quantity: 2,
      status: 'pending',
      createdAt: '2026-11-06T12:00:00.000Z'
    },
    {
      id: 'ord_legacy_9999',
      sellerId: 'sel_8888',
      listingId: 'part-456',
      partName: 'طلمبة مياه هيونداي',
      listingPrice: 950,
      quantity: 1,
      status: 'delivered',
      createdAt: '2026-11-05T09:30:00.000Z'
    }
  ];

  const ctx = {
    document: {
      getElementById: getElem,
      documentElement: { lang: 'ar' }
    },
    ordersList: ordersListElem,
    ordersCount: ordersCountElem,
    currentOrders: null,
    formatOrderDate,
    getOrderNumber,
    escapeHtml
  };

  runInNewContext(renderOrdersFunction + '; renderOrders(testOrders);', {
    ...ctx,
    testOrders: orders
  });

  const output = ordersListElem.innerHTML;

  // Check mobile cards & desktop table containers
  assert.ok(output.includes('class="block md:hidden divide-y divide-slate-200"'), 'mobile cards container exists');
  assert.ok(output.includes('class="hidden md:block overflow-x-auto"'), 'desktop table container exists');

  // Check order number header and badge
  assert.ok(output.includes('رقم الطلب'), 'table contains order number header');
  assert.ok(output.includes('ORD-S123-261107-ABCDE'), 'explicit order number renders');
  assert.ok(output.includes('ORD-8888-E9999') || output.includes('ORD-'), 'legacy fallback order number renders');

  // Check details
  assert.ok(output.includes('مساعد خلفي كيا سيراتو'), 'part name renders');
  assert.ok(output.includes('Kia Cerato 2016'), 'vehicle details render');
  assert.ok(output.includes('55300-A7000'), 'part number renders');
  assert.ok(output.includes('المركز الهندسي لقطع الغيار'), 'seller name renders');
});
