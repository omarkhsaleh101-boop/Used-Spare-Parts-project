import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPARE_LISTINGS_CAP,
  COMPARE_LISTINGS_STORAGE_KEY,
  FAVOURITE_LISTINGS_CAP,
  FAVOURITE_LISTINGS_STORAGE_KEY,
  RECENTLY_VIEWED_LISTINGS_CAP,
  RECENTLY_VIEWED_LISTINGS_STORAGE_KEY,
  buildListingShareText,
  buildListingShareUrl,
  buildWhatsAppShareHref,
  canCompareTogether,
  clearCompareListings,
  clearRecentlyViewedListings,
  compareGroupKey,
  groupCompareCandidates,
  isFavouriteListing,
  isInCompareListings,
  loadCompareListings,
  loadFavouriteListings,
  loadRecentlyViewedListings,
  recordRecentlyViewedListing,
  sanitizeListingSnapshot,
  toggleCompareListing,
  toggleFavouriteListing
} from '../src/features/listings/listing-library.js';

function mockStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
    data
  };
}

const DINAMO = {
  id: 'listing-1',
  part_name: 'دينامو أصلي',
  price: 8500,
  photo_urls: ['https://cdn.example.com/dinamo.jpg'],
  seller_name: 'محل النور',
  make: 'hyundai',
  model: 'elantra',
  year: '2018',
  warranty_days: 30,
  condition: 'استيراد',
  seller_location: 'الجيزة',
  category: 'كهرباء وكنترولات',
  subcategory: 'دينامو',
  seller_phone: '01001234567',
  phone: '01001234567',
  whatsapp: '01001234567'
};

test('sanitizeListingSnapshot whitelists display fields and drops contact data', () => {
  const snapshot = sanitizeListingSnapshot(DINAMO);
  assert.equal(snapshot.id, 'listing-1');
  assert.equal(snapshot.title, 'دينامو أصلي');
  assert.equal(snapshot.price, 8500);
  assert.equal(snapshot.photo, 'https://cdn.example.com/dinamo.jpg');
  assert.equal(snapshot.sellerName, 'محل النور');
  assert.match(snapshot.vehicleLabel, /هيونداي/);
  assert.match(snapshot.vehicleLabel, /2018/);
  assert.equal(snapshot.warrantyDays, 30);
  assert.equal(snapshot.conditionLabel, 'استيراد');
  assert.equal(snapshot.location, 'الجيزة');
  assert.equal(snapshot.subcategory, 'دينامو');
  assert.equal('seller_phone' in snapshot, false);
  assert.equal('phone' in snapshot, false);
  assert.equal('whatsapp' in snapshot, false);
  assert.equal(JSON.stringify(snapshot).includes('01001234567'), false);
});

test('sanitizeListingSnapshot: optional price and unstated warranty stay null, bad ids rejected', () => {
  const snapshot = sanitizeListingSnapshot({ id: 'x', title: 'قطعة', price: null });
  assert.equal(snapshot.price, null);
  assert.equal(snapshot.warrantyDays, null);
  assert.equal(sanitizeListingSnapshot({ title: 'no id' }), null);
  assert.equal(sanitizeListingSnapshot(null), null);
  assert.equal(sanitizeListingSnapshot({ id: 'x', photo: 'javascript:alert(1)' }).photo, '');
});

test('favourites toggle, persist under the v1 key, and report state', () => {
  const storage = mockStorage();
  const added = toggleFavouriteListing(DINAMO, storage);
  assert.equal(added.added, true);
  assert.equal(added.isFavourite, true);
  assert.equal(isFavouriteListing('listing-1', storage), true);
  assert.equal(isFavouriteListing(DINAMO, storage), true);
  assert.ok(storage.data.has(FAVOURITE_LISTINGS_STORAGE_KEY));
  assert.equal(loadFavouriteListings(storage)[0].title, 'دينامو أصلي');

  const removed = toggleFavouriteListing(DINAMO, storage);
  assert.equal(removed.added, false);
  assert.equal(removed.isFavourite, false);
  assert.deepEqual(loadFavouriteListings(storage), []);
});

test('favourites cap at 100, newest first, oldest dropped', () => {
  const storage = mockStorage();
  for (let i = 0; i < FAVOURITE_LISTINGS_CAP + 5; i += 1) {
    toggleFavouriteListing({ id: `fav-${i}`, title: `قطعة ${i}` }, storage);
  }
  const items = loadFavouriteListings(storage);
  assert.equal(items.length, FAVOURITE_LISTINGS_CAP);
  assert.equal(items[0].id, `fav-${FAVOURITE_LISTINGS_CAP + 4}`);
  assert.equal(items.at(-1).id, 'fav-5');
});

test('recently viewed dedupes to the front, caps at 12, and clears', () => {
  const storage = mockStorage();
  for (let i = 0; i < RECENTLY_VIEWED_LISTINGS_CAP + 3; i += 1) {
    recordRecentlyViewedListing({ id: `seen-${i}`, title: `قطعة ${i}` }, storage);
  }
  let items = loadRecentlyViewedListings(storage);
  assert.equal(items.length, RECENTLY_VIEWED_LISTINGS_CAP);
  assert.equal(items[0].id, `seen-${RECENTLY_VIEWED_LISTINGS_CAP + 2}`);
  assert.ok(storage.data.has(RECENTLY_VIEWED_LISTINGS_STORAGE_KEY));

  recordRecentlyViewedListing({ id: 'seen-5', title: 'قطعة 5' }, storage);
  items = loadRecentlyViewedListings(storage);
  assert.equal(items[0].id, 'seen-5');
  assert.equal(items.filter(item => item.id === 'seen-5').length, 1);
  assert.equal(items.length, RECENTLY_VIEWED_LISTINGS_CAP);

  assert.deepEqual(clearRecentlyViewedListings(storage), []);
  assert.deepEqual(loadRecentlyViewedListings(storage), []);
});

test('compare tray caps at 3 and reports full instead of evicting', () => {
  const storage = mockStorage();
  for (let i = 0; i < COMPARE_LISTINGS_CAP; i += 1) {
    const result = toggleCompareListing({ id: `cmp-${i}`, title: `قطعة ${i}` }, storage);
    assert.equal(result.added, true);
  }
  assert.ok(storage.data.has(COMPARE_LISTINGS_STORAGE_KEY));
  assert.equal(isInCompareListings('cmp-0', storage), true);

  const overflow = toggleCompareListing({ id: 'cmp-extra', title: 'زيادة' }, storage);
  assert.equal(overflow.added, false);
  assert.equal(overflow.full, true);
  assert.deepEqual(
    loadCompareListings(storage).map(item => item.id),
    ['cmp-0', 'cmp-1', 'cmp-2']
  );

  const removed = toggleCompareListing({ id: 'cmp-1' }, storage);
  assert.equal(removed.removed, true);
  assert.equal(removed.full, false);
  assert.deepEqual(clearCompareListings(storage), []);
  assert.deepEqual(loadCompareListings(storage), []);
});

test('corrupt stored JSON loads as empty for every list', () => {
  const storage = mockStorage({
    [FAVOURITE_LISTINGS_STORAGE_KEY]: '{not json',
    [RECENTLY_VIEWED_LISTINGS_STORAGE_KEY]: '{"not":"an array"}',
    [COMPARE_LISTINGS_STORAGE_KEY]: '[{"title":"no id"},42,null]'
  });
  assert.deepEqual(loadFavouriteListings(storage), []);
  assert.deepEqual(loadRecentlyViewedListings(storage), []);
  assert.deepEqual(loadCompareListings(storage), []);
  // Toggling on top of corruption recovers instead of throwing.
  assert.equal(toggleFavouriteListing(DINAMO, storage).added, true);
});

test('compareGroupKey normalizes part + make + model across spellings', () => {
  const a = { subcategory: 'دينامو', make: 'hyundai', model: 'elantra' };
  const b = { subcategory: 'دينامو', make: 'هيونداي', model: 'النترا' };
  const otherPart = { subcategory: 'مارش', make: 'hyundai', model: 'elantra' };
  const otherCar = { subcategory: 'دينامو', make: 'kia', model: 'cerato' };
  assert.equal(compareGroupKey(a), compareGroupKey(b));
  assert.notEqual(compareGroupKey(a), compareGroupKey(otherPart));
  assert.notEqual(compareGroupKey(a), compareGroupKey(otherCar));
  assert.equal(canCompareTogether(a, b), true);
  assert.equal(canCompareTogether(a, otherPart), false);
  // Category is the fallback part key; no part at all never groups.
  assert.ok(compareGroupKey({ category: 'فرامل', make: 'kia', model: 'cerato' }));
  assert.equal(compareGroupKey({ make: 'kia', model: 'cerato' }), '');
});

test('groupCompareCandidates returns only same-part groups of 2+, largest first', () => {
  const items = [
    { id: '1', subcategory: 'دينامو', make: 'hyundai', model: 'elantra' },
    { id: '2', subcategory: 'مارش', make: 'hyundai', model: 'elantra' },
    { id: '3', subcategory: 'دينامو', make: 'هيونداي', model: 'النترا' },
    { id: '4', subcategory: 'دينامو', make: 'hyundai', model: 'elantra' },
    { id: '5', make: 'hyundai', model: 'elantra' }
  ];
  const groups = groupCompareCandidates(items);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].items.map(item => item.id), ['1', '3', '4']);
  assert.deepEqual(groupCompareCandidates([]), []);
  assert.deepEqual(groupCompareCandidates(null), []);
});

test('share URL and WhatsApp href carry title, vehicle, price and link', () => {
  assert.equal(
    buildListingShareUrl('https://souq.example.com/', 'listing-1'),
    'https://souq.example.com/product_info_page?id=listing-1'
  );
  assert.equal(buildListingShareUrl('', 'a b'), '/product_info_page?id=a%20b');

  const href = buildWhatsAppShareHref({
    origin: 'https://souq.example.com',
    item: DINAMO,
    lang: 'ar'
  });
  assert.ok(href.startsWith('https://wa.me/?text='));
  const text = decodeURIComponent(href.slice('https://wa.me/?text='.length));
  assert.match(text, /دينامو أصلي/);
  assert.match(text, /هيونداي/);
  assert.match(text, /8,500 جنيه/);
  assert.match(text, /https:\/\/souq\.example\.com\/product_info_page\?id=listing-1/);
  // No seller contact details leak into the share text.
  assert.equal(text.includes('01001234567'), false);
});

test('share text says السعر عند التواصل for unpriced listings', () => {
  const text = buildListingShareText({
    origin: 'https://souq.example.com',
    item: { id: 'np-1', title: 'رفرف', price: null, make: 'kia', model: 'cerato' },
    lang: 'ar'
  });
  assert.match(text, /السعر عند التواصل/);
  const english = buildListingShareText({
    origin: 'https://souq.example.com',
    item: { id: 'np-1', title: 'Fender', price: null },
    lang: 'en'
  });
  assert.match(english, /Price on request/);
});
