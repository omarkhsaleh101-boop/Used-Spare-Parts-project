import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  formatOrderDate,
  formatOrderDeliveredDate,
  getOrderDeliveredAt,
  isOrderDeliveredStatus
} from '../src/features/orders/order-date.js';
import { mapOrderRowToClient } from '../supabase-client.js';
import { buildOrdersCsv } from '../src/features/admin/admin-helpers.js';

test('formats order creation date and time in the selected language and local timezone', () => {
  const timestamp = '2026-11-06T15:04:00.000Z';
  for (const [language, locale] of [['ar', 'ar-EG'], ['en', 'en-GB']]) {
    const expected = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp));
    assert.equal(formatOrderDate(timestamp, language), expected);
  }
});

test('shows an unavailable marker for absent or invalid timestamps', () => {
  for (const value of [undefined, null, '', 'not a date', 0]) {
    assert.equal(formatOrderDate(value), '—');
  }
});

test('resolves and formats delivered status timestamps with safe fallback for legacy delivered orders', () => {
  assert.equal(isOrderDeliveredStatus('delivered'), true);
  assert.equal(isOrderDeliveredStatus('COMPLETED'), true);
  assert.equal(isOrderDeliveredStatus('pending'), false);
  assert.equal(isOrderDeliveredStatus('accepted'), false);

  const deliveredTs = '2026-12-01T18:30:00.000Z';
  const updatedTs = '2026-12-01T17:00:00.000Z';

  // Explicit deliveredAt takes precedence
  assert.equal(getOrderDeliveredAt({ status: 'delivered', deliveredAt: deliveredTs, updatedAt: updatedTs }), deliveredTs);
  assert.equal(getOrderDeliveredAt({ status: 'delivered', delivered_at: deliveredTs, updated_at: updatedTs }), deliveredTs);
  assert.equal(formatOrderDeliveredDate({ status: 'delivered', deliveredAt: deliveredTs }, 'en'), formatOrderDate(deliveredTs, 'en'));
  assert.equal(formatOrderDeliveredDate({ status: 'delivered', deliveredAt: deliveredTs }, 'ar'), formatOrderDate(deliveredTs, 'ar'));

  // Legacy delivered order falls back cleanly to updatedAt
  assert.equal(getOrderDeliveredAt({ status: 'delivered', updatedAt: updatedTs }), updatedTs);

  // Non-delivered orders never display a delivered timestamp from updatedAt
  assert.equal(getOrderDeliveredAt({ status: 'pending', updatedAt: updatedTs }), null);
  assert.equal(getOrderDeliveredAt({ status: 'accepted', updatedAt: updatedTs }), null);
  assert.equal(getOrderDeliveredAt({ status: 'cancelled', updatedAt: updatedTs }), null);
  assert.equal(formatOrderDeliveredDate({ status: 'accepted', updatedAt: updatedTs }, 'ar'), '');

  // Row mapper maps delivered_at and legacy fallback
  const mappedExplicit = mapOrderRowToClient({
    id: 'o-1',
    status: 'delivered',
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: updatedTs,
    delivered_at: deliveredTs
  });
  assert.equal(mappedExplicit.deliveredAt, deliveredTs);

  const mappedPending = mapOrderRowToClient({
    id: 'o-2',
    status: 'pending',
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: updatedTs
  });
  assert.equal(mappedPending.deliveredAt, null);

  // Admin CSV export includes Delivered At column
  const csv = buildOrdersCsv([
    { order_number: 'ORD-1', status: 'delivered', part_name: 'Brake Pad', quantity: 1, listing_price: 500, created_at: '2026-12-01T10:00:00.000Z', delivered_at: deliveredTs },
    { order_number: 'ORD-2', status: 'pending', part_name: 'Oil Filter', quantity: 1, listing_price: 200, created_at: '2026-12-01T11:00:00.000Z', updated_at: updatedTs }
  ]);
  assert.ok(csv.includes('Created At,Delivered At'));
  assert.ok(csv.includes(deliveredTs));
});

test('delivered status timestamp is wired in migration 018 and buyer, seller, and admin order views', async () => {
  const [migrationSql, buyerHtml, sellerHtml, adminJs] = await Promise.all([
    readFile(new URL('../supabase/migrations/018_order_delivered_timestamp.sql', import.meta.url), 'utf8'),
    readFile(new URL('../buyer_account/code.html', import.meta.url), 'utf8'),
    Promise.all([
      readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/dashboard/orders-tab.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n')),
    readFile(new URL('../src/features/admin/admin-dashboard.js', import.meta.url), 'utf8')
  ]);

  assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ/i);
  assert.match(migrationSql, /delivered_at = COALESCE\(delivered_at, now\(\)\)/i);
  assert.match(buyerHtml, /formatOrderDeliveredDate/);
  assert.match(buyerHtml, /data-order-delivered-at/);
  assert.match(sellerHtml, /formatOrderDeliveredDate/);
  assert.match(sellerHtml, /data-order-delivered-at/);
  assert.match(adminJs, /data-order-delivered-at/);
});

