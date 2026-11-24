import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { getOrderPage } from '../order-pagination.js';
import { formatOrderDate } from '../order-date.js';
import { getOrderNumber } from '../order-number.js';
import { escapeHtml } from '../html-utils.js';
import {
  generateProductUuid,
  isInventoryTrackingEnabled,
  isListingAvailable,
  getAvailableListingQuantity,
  buildListingDocument,
  mapListingRowToClient
} from '../supabase-client.js';

const html = await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8');
const identityFunction = html.match(/  async function loadSellerIdentity\(seller\) \{[\s\S]*?\n  \}/)?.[0];
assert.ok(identityFunction, 'seller identity loader exists');

async function loadIdentity(user, getProfile) {
  const elements = Object.fromEntries(
    ['seller-welcome-name', 'seller-store-name', 'seller-store-address', 'seller-profile-error']
      .map(id => [id, {
        textContent: '',
        attributes: new Set(),
        classList: { removed: [], remove(name) { this.removed.push(name); } },
        setAttribute(name) { this.attributes.add(name); }
      }])
  );
  const errors = [];
  const loader = runInNewContext(`(${identityFunction})`, {
    document: { getElementById: id => elements[id] },
    getSellerProfile: getProfile,
    console: { error: (...args) => errors.push(args) }
  });
  await loader(user);
  return { elements, errors };
}

test('seller identity comes from the seller profile without translating personal data', async () => {
  let requestedUid;
  const { elements } = await loadIdentity({ uid: 'seller-1', displayName: 'Account name' }, async uid => {
    requestedUid = uid;
    return { sellerName: 'Seller Name', storeName: 'Store Name', address: 'Store Address' };
  });
  assert.equal(requestedUid, 'seller-1');
  assert.equal(elements['seller-welcome-name'].textContent, ' Seller Name');
  assert.equal(elements['seller-store-name'].textContent, 'Store Name');
  assert.ok(elements['seller-store-name'].attributes.has('data-preserve-language'));
  assert.equal(elements['seller-store-address'].textContent, 'Store Address');
});

test('missing profiles use the account name and anonymous users do not fetch profiles', async () => {
  const missing = await loadIdentity({ uid: 'seller-1', displayName: 'Account name' }, async () => null);
  assert.equal(missing.elements['seller-welcome-name'].textContent, ' Account name');
  assert.equal(missing.elements['seller-store-name'].textContent, '');
  const anonymous = await loadIdentity({ uid: 'anonymous', isAnonymous: true }, () => {
    throw new Error('anonymous users must not fetch profiles');
  });
  assert.equal(anonymous.errors.length, 0);
});

test('profile errors are logged and surfaced without inventing a store name', async () => {
  const { elements, errors } = await loadIdentity(
    { uid: 'seller-1', displayName: 'Account name' },
    async () => { throw new Error('profile unavailable'); }
  );
  assert.equal(elements['seller-welcome-name'].textContent, ' Account name');
  assert.equal(elements['seller-store-name'].textContent, '');
  assert.deepEqual(elements['seller-profile-error'].classList.removed, ['hidden']);
  assert.equal(errors.length, 1);
});

test('generateProductUuid creates unique valid PostgreSQL UUIDs', () => {
  const id1 = generateProductUuid();
  const id2 = generateProductUuid();
  assert.notEqual(id1, id2);
  assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.match(id2, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test('renderOrders renders responsive mobile cards and desktop table with full details and action buttons', () => {
  const renderOrdersFunction = html.match(/  function renderOrders\(\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(renderOrdersFunction, 'renderOrders function exists');

  const elements = {};
  const getElem = id => elements[id] || (elements[id] = {
    textContent: '',
    innerHTML: '',
    classList: { toggle() {}, add() {}, remove() {} },
    disabled: false
  });

  const orders = [
    {
      id: 'ord-pending',
      orderNumber: 'ORD-TEST-261107-12345',
      listingId: 'list-1',
      partName: 'مساعدين أمامية تويوتا',
      listingMake: 'تويوتا',
      listingModel: 'كورولا',
      listingYear: '2020',
      quantity: 2,
      buyerName: 'أحمد محمود',
      buyerContact: '01012345678',
      status: 'pending',
      createdAt: '2026-11-06T10:00:00.000Z'
    },
    {
      id: 'ord-accepted',
      listingId: 'list-2',
      partName: 'كباس تكييف هيونداي',
      listingMake: 'هيونداي',
      listingModel: 'إلنترا',
      listingYear: '2019',
      quantity: 1,
      buyerName: 'سارة علي',
      buyerContact: '01198765432',
      status: 'accepted',
      createdAt: '2026-11-06T11:00:00.000Z'
    }
  ];

  const ctx = {
    document: {
      getElementById: getElem,
      documentElement: { lang: 'ar' }
    },
    sellerOrders: orders,
    ordersPage: 1,
    getOrderPage,
    formatOrderDate,
    getOrderNumber,
    escapeHtml
  };

  runInNewContext(renderOrdersFunction + '; renderOrders();', ctx);
  const htmlOutput = elements['seller-orders-list'].innerHTML;

  // Verify responsive structure: mobile card container and desktop table container
  assert.ok(htmlOutput.includes('class="block lg:hidden divide-y divide-outline-variant"'), 'mobile container exists');
  assert.ok(htmlOutput.includes('class="hidden lg:block overflow-x-auto"'), 'desktop container exists');

  // Verify mobile view renders cards with part info, vehicle compatibility, quantity, buyer info, and call link
  assert.ok(htmlOutput.includes('href="/product_info_page?id=list-1"'), 'part link exists');
  assert.ok(htmlOutput.includes('مساعدين أمامية تويوتا'), 'part name exists');
  assert.ok(htmlOutput.includes('تويوتا كورولا 2020'), 'vehicle info exists');
  assert.ok(htmlOutput.includes('2 قطعة'), 'quantity badge exists');
  assert.ok(htmlOutput.includes('أحمد محمود'), 'buyer name exists');
  assert.ok(htmlOutput.includes('href="tel:01012345678"'), 'buyer direct call button exists');

  // Verify pending order action buttons (accept & cancel) are present in mobile card without horizontal scroll
  assert.ok(htmlOutput.includes('data-order-action="accepted" data-id="ord-pending"'), 'accept button on pending order exists');
  assert.ok(htmlOutput.includes('data-order-action="cancelled" data-id="ord-pending"'), 'cancel button on pending order exists');

  // Verify order number renders in both mobile cards and desktop table
  assert.ok(htmlOutput.includes('رقم الطلب'), 'order number header or label exists');
  assert.ok(htmlOutput.includes('ORD-TEST-261107-12345'), 'explicit order number renders in view');
  assert.ok(htmlOutput.includes('ORD-EPTED'), 'fallback order number for legacy order renders');

  // Verify accepted order action buttons (delivered & cancel)
  assert.ok(htmlOutput.includes('data-order-action="delivered" data-id="ord-accepted"'), 'confirm delivery button on accepted order exists');
  assert.ok(htmlOutput.includes('data-order-action="cancelled" data-id="ord-accepted"'), 'cancel button on accepted order exists');
});

test('per-seller inventory tracking can be disabled (default) or enabled per seller', async () => {
  const sellerUuid = generateProductUuid();

  // Seller with inventory disabled (default): product is available until manually marked isAvailable: false, even if quantity is 0
  const untrackBuilt = buildListingDocument(
    { partName: 'فتيس', price: 5000, quantity: 0, reservedQuantity: 0, isAvailable: true, trackInventory: false },
    sellerUuid
  );
  const untrackItem = mapListingRowToClient(untrackBuilt.row);
  assert.equal(untrackItem.trackInventory, false);
  assert.equal(isInventoryTrackingEnabled(untrackItem), false);
  assert.equal(isListingAvailable(untrackItem), true);
  assert.ok(getAvailableListingQuantity(untrackItem) > 0);

  // When manually marked unavailable, it becomes unavailable
  const manuallyUnavailable = { ...untrackItem, isAvailable: false };
  assert.equal(isListingAvailable(manuallyUnavailable), false);
  assert.equal(getAvailableListingQuantity(manuallyUnavailable), 0);

  // Seller with inventory enabled: availability depends on quantity - reservedQuantity > 0
  const trackedBuilt = buildListingDocument(
    { partName: 'كمبروسر', price: 3000, quantity: 2, reservedQuantity: 2, isAvailable: true, trackInventory: true },
    sellerUuid
  );
  const trackedItem = mapListingRowToClient(trackedBuilt.row);
  assert.equal(trackedItem.trackInventory, true);
  assert.equal(isInventoryTrackingEnabled(trackedItem), true);
  assert.equal(isListingAvailable(trackedItem), false);
  assert.equal(getAvailableListingQuantity(trackedItem), 0);

  const trackedInStock = { ...trackedItem, reservedQuantity: 1, isAvailable: true };
  assert.equal(isListingAvailable(trackedInStock), true);
  assert.equal(getAvailableListingQuantity(trackedInStock), 1);

  // Verify seller_account and seller_dashboard have the inventory tracking toggle controls
  const sellerAccountHtml = await readFile(new URL('../seller_account/code.html', import.meta.url), 'utf8');
  assert.ok(sellerAccountHtml.includes('id="seller-profile-track-inventory"'), 'seller account has trackInventory checkbox');
  assert.ok(html.includes('id="seller-track-inventory-toggle"'), 'seller dashboard has trackInventory toggle');
});
