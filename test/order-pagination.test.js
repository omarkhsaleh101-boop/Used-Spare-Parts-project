import test from 'node:test';
import assert from 'node:assert/strict';
import { getOrderPage } from '../order-pagination.js';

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
