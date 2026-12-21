import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOrderNumber, getOrderNumber } from '../src/features/orders/order-number.js';

test('generateOrderNumber generates formatted unique order numbers', () => {
  const sellerId = 'seller_usr_abc123';
  const orderNum = generateOrderNumber(sellerId);

  // Format: ORD-{SELLER_CODE}-{YYMMDD}-{RANDOM}
  assert.match(orderNum, /^ORD-C123-\d{6}-[A-Z0-9]+$/);
});

test('generateOrderNumber uses GEN when sellerId is omitted or empty', () => {
  const orderNum1 = generateOrderNumber();
  const orderNum2 = generateOrderNumber('');
  assert.match(orderNum1, /^ORD-GEN-\d{6}-[A-Z0-9]+$/);
  assert.match(orderNum2, /^ORD-GEN-\d{6}-[A-Z0-9]+$/);
});

test('generateOrderNumber guarantees uniqueness across calls', () => {
  const set = new Set();
  for (let i = 0; i < 100; i++) {
    const num = generateOrderNumber('seller_9999');
    assert.equal(set.has(num), false, `Collision detected: ${num}`);
    set.add(num);
  }
});

test('getOrderNumber returns orderNumber when present', () => {
  const order = {
    id: 'ord_123',
    orderNumber: 'ORD-9999-261107-ABCDE'
  };
  assert.equal(getOrderNumber(order), 'ORD-9999-261107-ABCDE');
});

test('getOrderNumber falls back deterministically for legacy orders', () => {
  const legacyOrder = {
    id: 'order_doc_789456',
    sellerId: 'seller_xyz999'
  };
  assert.equal(getOrderNumber(legacyOrder), 'ORD-Z999-89456');

  const legacyNoSeller = {
    id: 'order_doc_12345'
  };
  assert.equal(getOrderNumber(legacyNoSeller), 'ORD-12345');
});

test('getOrderNumber handles missing or null orders safely', () => {
  assert.equal(getOrderNumber(null), '—');
  assert.equal(getOrderNumber(undefined), '—');
  assert.equal(getOrderNumber({}), '—');
});
