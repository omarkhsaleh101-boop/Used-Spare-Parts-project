import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  addToCartItems,
  cartTotals,
  detectMaterialListingChanges,
  findLowStockListings,
  groupCartBySeller,
  isTradeAccount,
  listingViewDedupeKey,
  normalizeFavouriteSeller,
  normalizeLowStockThreshold,
  planRepeatOrder,
  resolveEditedListingStatus,
  resolveListingPrice,
  summarizeListingViews,
  validateCartAgainstListings
} from '../src/features/seller/workshop-trade.js';

const read = (rel) => readFile(new URL(rel, import.meta.url), 'utf8');

test('material edits re-enter moderation; price/quantity edits stay live', () => {
  const approved = { status: 'approved', partName: 'فانوس', price: 1000, quantity: 3, photoUrls: ['a.jpg'] };
  assert.deepEqual(detectMaterialListingChanges(approved, { price: 900, quantity: 2 }), []);
  assert.equal(resolveEditedListingStatus(approved, { price: null }).status, 'approved');
  assert.deepEqual(detectMaterialListingChanges(approved, { partName: 'فانوس أمامي' }), ['partName']);
  const material = resolveEditedListingStatus(approved, { photoUrls: ['b.jpg'] });
  assert.equal(material.status, 'pending');
  assert.equal(material.resubmitted, false);
});

test('rejected listing edit resubmits to moderation', () => {
  const rejected = { status: 'rejected', partName: 'فانوس' };
  const result = resolveEditedListingStatus(rejected, { partName: 'فانوس أمامي يمين' });
  assert.equal(result.status, 'pending');
  assert.equal(result.resubmitted, true);
});

test('trade price only for workshop/trader, never own listing, unpriced stays unpriced', () => {
  const listing = { price: 1000, tradePrice: 800, sellerId: 'seller-1' };
  assert.equal(isTradeAccount('workshop'), true);
  assert.equal(isTradeAccount('trader'), true);
  assert.equal(isTradeAccount('buyer'), false);
  assert.deepEqual(resolveListingPrice(listing, { accountType: 'buyer' }).price, 1000);
  assert.equal(resolveListingPrice(listing, { accountType: 'buyer' }).tradePrice, null);
  assert.equal(resolveListingPrice(listing, { accountType: 'workshop' }).price, 800);
  assert.equal(resolveListingPrice(listing, { accountType: 'trader' }).priceType, 'trade');
  assert.equal(resolveListingPrice(listing, { accountType: 'workshop', buyerId: 'seller-1' }).price, 1000);
  const unpriced = { price: null, tradePrice: 800, sellerId: 'seller-1' };
  assert.equal(resolveListingPrice(unpriced, { accountType: 'buyer' }).price, null);
  assert.equal(resolveListingPrice(unpriced, { accountType: 'workshop' }).price, 800);
  assert.equal(resolveListingPrice({ price: null }, { accountType: 'workshop' }).price, null);
});

test('cart merges quantities, groups by seller, totals keep unpriced honest', () => {
  let items = addToCartItems([], { listingId: 'l1', sellerId: 's1', sellerName: 'أ', partName: 'فانوس', price: 100, quantity: 1 });
  items = addToCartItems(items, { listingId: 'l1', sellerId: 's1', price: 100, quantity: 2 });
  items = addToCartItems(items, { listingId: 'l2', sellerId: 's2', sellerName: 'ب', partName: 'كباس', price: null });
  assert.equal(items.length, 2);
  assert.equal(items[0].quantity, 3);
  const groups = groupCartBySeller(items);
  assert.equal(groups.length, 2);
  const totals = cartTotals(items);
  assert.equal(totals.subtotal, 300);
  assert.equal(totals.hasUnpriced, true);
  assert.equal(totals.itemCount, 4);
});

test('cart checkout revalidation flags unavailable, stock-short and price-changed lines', () => {
  const items = [
    { listingId: 'ok', sellerId: 's1', price: 100, quantity: 1 },
    { listingId: 'gone', sellerId: 's1', price: 100, quantity: 1 },
    { listingId: 'short', sellerId: 's1', price: 100, quantity: 5 },
    { listingId: 'moved', sellerId: 's1', price: 100, quantity: 1 },
    { listingId: 'trade', sellerId: 's1', price: 100, priceType: 'retail', quantity: 1 }
  ];
  const listings = {
    ok: { id: 'ok', status: 'approved', price: 100 },
    short: { id: 'short', status: 'approved', price: 100, trackInventory: true, quantity: 2, reservedQuantity: 0 },
    moved: { id: 'moved', status: 'approved', price: 120 },
    trade: { id: 'trade', status: 'approved', price: 100, tradePrice: 80 }
  };
  const retail = validateCartAgainstListings(items, listings, { accountType: 'buyer' });
  assert.deepEqual(retail.map(v => v.status), ['ok', 'unavailable', 'stock_short', 'price_changed', 'ok']);
  const workshop = validateCartAgainstListings(items, listings, { accountType: 'workshop' });
  assert.equal(workshop[4].status, 'price_changed');
  assert.equal(workshop[4].currentPrice, 80);
  assert.equal(workshop[4].priceType, 'trade');
});

test('repeat order re-adds available, flags unavailable and price-changed, dedupes', () => {
  const orders = [
    { listingId: 'l1', quantity: 2, listingPrice: 100, partName: 'فانوس' },
    { listingId: 'l1', quantity: 1, listingPrice: 100, partName: 'فانوس' },
    { listingId: 'l2', quantity: 1, listingPrice: 50, partName: 'كباس' },
    { listingId: 'l3', quantity: 1, listingPrice: 70, partName: 'دينامو' }
  ];
  const listings = [
    { id: 'l1', status: 'approved', price: 110, sellerId: 's1', partName: 'فانوس' },
    { id: 'l3', status: 'approved', price: 70, sellerId: 's2', partName: 'دينامو' }
  ];
  const plan = planRepeatOrder(orders, listings, { accountType: 'buyer' });
  assert.deepEqual(plan.addable.map(i => i.listingId), ['l1', 'l3']);
  assert.equal(plan.addable[0].priceSnapshot, 110);
  assert.deepEqual(plan.flagged.map(f => f.reason).sort(), ['price_changed', 'unavailable']);
});

test('low-stock alerts only for tracked, non-draft listings at/below threshold', () => {
  assert.equal(normalizeLowStockThreshold('3'), 3);
  assert.equal(normalizeLowStockThreshold('x'), 2);
  const low = findLowStockListings([
    { id: 'a', trackInventory: true, quantity: 3, reservedQuantity: 1, status: 'approved' },
    { id: 'b', trackInventory: true, quantity: 10, status: 'approved' },
    { id: 'c', trackInventory: false, quantity: 0, status: 'approved' },
    { id: 'd', trackInventory: true, quantity: 0, status: 'draft' }
  ], 2);
  assert.deepEqual(low.map(l => l.id), ['a']);
  assert.equal(low[0].availableQuantity, 2);
});

test('listing views dedupe key and 30-day summary use real rows only', () => {
  assert.equal(
    listingViewDedupeKey({ listingId: 'l1', viewerKey: 'v1', date: new Date('2026-12-18T10:00:00Z') }),
    'l1:v1:2026-12-18'
  );
  const summary = summarizeListingViews([
    { listing_id: 'l1', view_date: '2026-12-18' },
    { listing_id: 'l1', view_date: '2026-12-17' },
    { listing_id: 'l2', view_date: '2026-11-01' }
  ], { now: new Date('2026-12-18T12:00:00Z') });
  assert.equal(summary.totalViews, 3);
  assert.equal(summary.viewsLast30Days, 2);
  assert.equal(summary.trend.length, 30);
  assert.deepEqual(summary.perListing[0], { listingId: 'l1', views: 2 });
});

test('favourite seller normalization', () => {
  assert.equal(normalizeFavouriteSeller({}), null);
  const fav = normalizeFavouriteSeller({ sellerId: 's1', sellerName: 'متجر النور', isVerified: true });
  assert.equal(fav.sellerId, 's1');
  assert.equal(fav.storeName, 'متجر النور');
  assert.equal(fav.isVerified, true);
});

test('migration 038 keeps trade prices private and wires moderation resubmit', async () => {
  const sql = await read('../supabase/migrations/038_seller_ops_workshop_trade.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.listing_trade_prices/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.listing_trade_prices FROM anon/);
  assert.match(sql, /is_trade_buyer/);
  assert.match(sql, /account_type/);
  assert.match(sql, /cart_group_id/);
  assert.match(sql, /price_type/);
  assert.match(sql, /listing_views/);
  assert.match(sql, /favourite_sellers/);
  assert.match(sql, /cart_items/);
  assert.match(sql, /low_stock_threshold/);
  assert.doesNotMatch(sql, /DROP COLUMN[^;]*part_number/i);
});

test('no OEM UI, hardcoded phone or invented detail product remains', async () => {
  const [detail, dashboard, dashboardJs, dashFirst, dashManual, dashOrders, dashInv, dashVisual, creation, creationJs, importPage, importPageJs, admin, capture, captureJs] = await Promise.all([
    Promise.all([read('../product_info_page/code.html'), read('../src/features/listings/product-info.page.js')]).then(parts => parts.join('\n')),
    read('../seller_dashboard/code.html'),
    read('../src/features/seller/dashboard/index.js'),
    read('../src/features/seller/dashboard/first-steps.js'),
    read('../src/features/seller/dashboard/manual-order-modal.js'),
    read('../src/features/seller/dashboard/orders-tab.js'),
    read('../src/features/seller/dashboard/inventory-table.js'),
    read('../src/features/seller/dashboard/visual-proof-dialog.js'),
    read('../seller_product_creation/code.html'),
    read('../src/features/seller/seller-product-creation.page.js'),
    read('../seller_product_import/code.html'),
    read('../src/features/seller/seller-product-import.page.js'),
    read('../admin/code.html'),
    read('../order_capture/code.html'),
    read('../src/features/orders/order-capture.page.js')
  ]);
  for (const html of [detail, dashboard, dashboardJs, dashFirst, dashManual, dashOrders, dashInv, dashVisual, creation, creationJs, importPage, importPageJs, admin, capture, captureJs]) {
    assert.doesNotMatch(html, /OEM/);
    assert.doesNotMatch(html, /01029988770/);
  }
  assert.doesNotMatch(detail, /#OEM|detail-part-number/);
  assert.match(detail, /جاري تحميل تفاصيل القطعة/);
  assert.match(dashboard, /full-edit-dialog/);
  assert.match(dashInv, /عدّل وابعت للمراجعة/);
  assert.match(dashboard, /seller-low-stock/);
  assert.match(creation, /create-trade-price/);
  assert.match(importPage, /سعر الورشة/);
});

test('cart, favourites and trade UI hooks are wired on buyer surfaces', async () => {
  const [listing, detail, buyer, sellers, profile, card] = await Promise.all([
    Promise.all([read('../listing_page/code.html'), read('../src/features/listings/listing-page.page.js')]).then(parts => parts.join('\n')),
    Promise.all([read('../product_info_page/code.html'), read('../src/features/listings/product-info.page.js')]).then(parts => parts.join('\n')),
    read('../buyer_account/code.html'),
    read('../sellers_page/code.html'),
    read('../seller_profile/code.html'),
    read('../src/features/listings/product-card.js')
  ]);
  assert.match(card, /data-add-to-cart/);
  assert.match(card, /ضيف للسلة/);
  assert.match(listing, /mountCart/);
  assert.match(detail, /mountCart/);
  assert.match(detail, /recordListingView/);
  assert.match(buyer, /buyer-account-type/);
  assert.match(buyer, /planRepeatOrder/);
  assert.match(buyer, /favourite-sellers-list/);
  assert.match(sellers, /favouriteSellerButtonHtml/);
  assert.match(profile, /favouriteSellerButtonHtml/);
});
