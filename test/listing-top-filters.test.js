import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  applyTopBarFilters,
  sortAndEnrichListings
} from '../src/features/listings/listing-top-filters.js';
import {
  resolveEgyptAreaById,
  resolveEgyptLocationCoordinates
} from '../src/features/seller/seller-location-map.js';
import { renderMarketplaceProductCard } from '../src/features/listings/product-card.js';

const SAMPLE_LISTINGS = [
  {
    id: 'l-used-perfect',
    sellerId: '11111111-1111-4111-8111-111111111111',
    partName: 'فانوس أمامي',
    partType: 'used',
    conditionGrade: 'perfect',
    price: 1500,
    sellerIsVerified: true,
    photoUrls: ['https://example.com/1.jpg']
  },
  {
    id: 'l-new',
    sellerId: '22222222-2222-4222-8222-222222222222',
    partName: 'فلتر هواء',
    partType: 'new',
    price: 450,
    sellerIsVerified: false,
    photoUrls: []
  },
  {
    id: 'l-used-fair',
    sellerId: '33333333-3333-4333-8333-333333333333',
    partName: 'باب خلفي',
    partType: 'used',
    conditionGrade: 'fair',
    price: 3200,
    sellerIsVerified: true,
    photoUrls: ['https://placehold.co/200x200']
  },
  {
    id: 'l-unpriced',
    sellerId: '44444444-4444-4444-8444-444444444444',
    partName: 'مراية جانبية',
    partType: 'used',
    conditionGrade: 'good',
    price: 0,
    sellerIsVerified: false,
    photoUrls: ['https://example.com/2.jpg']
  }
];

test('applyTopBarFilters filters by product type (imported/used vs new), price range, condition, verified seller, and real photos', () => {
  assert.deepEqual(
    applyTopBarFilters(SAMPLE_LISTINGS, { partType: 'imported' }).map(i => i.id),
    ['l-used-perfect', 'l-used-fair', 'l-unpriced']
  );
  assert.deepEqual(
    applyTopBarFilters(SAMPLE_LISTINGS, { partType: 'new' }).map(i => i.id),
    ['l-new']
  );
  assert.deepEqual(
    applyTopBarFilters(SAMPLE_LISTINGS, { minPrice: '500', maxPrice: '2000' }).map(i => i.id),
    ['l-used-perfect']
  );
  // Handles swapped min/max bounds gracefully
  assert.deepEqual(
    applyTopBarFilters(SAMPLE_LISTINGS, { minPrice: '2000', maxPrice: '400' }).map(i => i.id),
    ['l-used-perfect', 'l-new']
  );
  assert.deepEqual(
    applyTopBarFilters(SAMPLE_LISTINGS, { conditionGrade: 'perfect' }).map(i => i.id),
    ['l-used-perfect']
  );
  assert.deepEqual(
    applyTopBarFilters(SAMPLE_LISTINGS, { verifiedOnly: true }).map(i => i.id),
    ['l-used-perfect', 'l-used-fair']
  );
  assert.deepEqual(
    applyTopBarFilters(SAMPLE_LISTINGS, { hasPhotos: true }).map(i => i.id),
    ['l-used-perfect', 'l-unpriced']
  );
});

test('sortAndEnrichListings sorts by price ascending/descending and nearest seller distance', () => {
  const asc = sortAndEnrichListings(SAMPLE_LISTINGS, { sortBy: 'price_asc' });
  assert.deepEqual(asc.map(i => i.id), ['l-new', 'l-used-perfect', 'l-used-fair', 'l-unpriced']);

  const desc = sortAndEnrichListings(SAMPLE_LISTINGS, { sortBy: 'price_desc' });
  assert.deepEqual(desc.map(i => i.id), ['l-used-fair', 'l-used-perfect', 'l-new', 'l-unpriced']);

  const userLocation = { lat: 30.0444, lng: 31.2357 }; // Downtown Cairo
  const sellerLocationsById = {
    '11111111-1111-4111-8111-111111111111': { lat: 30.12, lng: 31.32 }, // ~11.6 km
    '22222222-2222-4222-8222-222222222222': { lat: 30.05, lng: 31.24 }, // ~0.7 km (nearest)
    '33333333-3333-4333-8333-333333333333': { lat: 31.2001, lng: 29.9187 } // Alexandria ~179 km
  };

  const nearest = sortAndEnrichListings(SAMPLE_LISTINGS, {
    sortBy: 'nearest',
    userLocation,
    sellerLocationsById
  });
  assert.deepEqual(nearest.map(i => i.id), ['l-new', 'l-used-perfect', 'l-used-fair', 'l-unpriced']);
  assert.ok(nearest[0]._distanceKm < nearest[1]._distanceKm);
  assert.equal(nearest[3]._distanceKm, null);

  const cardHtml = renderMarketplaceProductCard(nearest[0], { lang: 'ar' });
  assert.match(cardHtml, /على بُعد/);
});

test('listing_page: chips row on top, sidebar on desktop, drawer on mobile, no top filter bar', async () => {
  const html = `${await readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')}`;
  // No duplicated top filter bar / mobile modal slots
  assert.ok(!html.includes('id="listing-top-filter-bar"'));
  assert.ok(!html.includes('mobile-modal-top-filters'));
  assert.ok(!html.includes('id="listing-top-filter-controls"'));
  // Quick chips row above results: الكل/استيراد/جديد/بصور/المفضلة, single elements
  assert.ok(html.includes('id="listing-quick-chips"'));
  for (const id of ['top-filter-photos-btn', 'top-filter-favourites-btn']) {
    assert.equal(html.split(`id="${id}"`).length - 1, 1, `${id} must exist exactly once`);
  }
  assert.ok(html.indexOf('id="listing-quick-chips"') < html.indexOf('id="listings-container"'));
  assert.ok(html.indexOf('id="active-filters-bar"') < html.indexOf('id="listings-container"'));
  // All other filters live once, inside the sidebar form
  const aside = html.slice(html.indexOf('id="listing-filters-aside"'), html.indexOf('id="listings-section"'));
  for (const id of ['top-filter-min-price', 'top-filter-max-price', 'top-filter-nearest-btn',
    'top-filter-condition', 'top-filter-seller', 'top-filter-governorate', 'top-filter-verified-btn',
    'location-manual-area-select', 'location-retry-gps-btn', 'listing-saved-car', 'filter-year-from']) {
    assert.ok(aside.includes(`id="${id}"`), `${id} must be in the sidebar/drawer`);
    assert.equal(html.split(`id="${id}"`).length - 1, 1, `${id} must exist exactly once`);
  }
  for (const heading of ['العربية', 'القطعة', 'السعر والمكان', 'خيارات إضافية', 'مسح الكل', 'عرض النتائج']) {
    assert.ok(aside.includes(heading), `sidebar group: ${heading}`);
  }
  // Single filter form
  assert.equal(html.split('data-parts-search data-auto-search').length - 1, 1);
  // Drawer below lg, sidebar at lg; slim results header with count/sort/page-size
  assert.match(html, /@media \(min-width: 1024px\)/);
  assert.match(html, /@media \(max-width: 1023\.98px\)/);
  assert.ok(html.includes('id="mobile-filter-open-btn"'));
  assert.ok(html.includes('id="mobile-filter-badge"'));
  assert.ok(html.includes('aria-haspopup="dialog"'));
  assert.ok(html.includes('id="listings-page-size-header"'));
  assert.ok(html.includes('id="desktop-sort-slot"'));
  assert.ok(html.includes('id="top-filter-sort"'));
  assert.ok(html.includes('updateFilterSubmitLabel'));
});

test('sortAndEnrichListings resolves Egyptian district and governorate fallback coordinates when map API coords are absent', () => {
  const nasrCity = resolveEgyptAreaById('cairo_nasr_city');
  assert.ok(nasrCity && nasrCity.lat > 30 && nasrCity.lng > 31);
  assert.equal(resolveEgyptLocationCoordinates('القاهرة، مدينة الحرفيين')?.areaId, 'cairo_herafyeen');

  const listings = [
    { id: 'far-alex', sellerId: 's-alex', sellerLocation: 'الإسكندرية', price: 1000 },
    { id: 'near-nasr', sellerId: 's-nasr', sellerLocation: 'القاهرة، مدينة نصر', price: 1200 },
    { id: 'mid-oct', sellerId: 's-oct', sellerLocation: 'الجيزة، 6 أكتوبر', price: 900 }
  ];

  const sorted = sortAndEnrichListings(listings, {
    sortBy: 'nearest',
    userLocation: { lat: nasrCity.lat, lng: nasrCity.lng },
    sellerLocationsById: {}
  });
  assert.deepEqual(sorted.map(i => i.id), ['near-nasr', 'mid-oct', 'far-alex']);
  assert.equal(sorted[0]._distanceKm, 0);
  assert.ok(sorted[1]._distanceKm < sorted[2]._distanceKm);
});

test('renderMarketplaceProductCard hides part-name pill when product title matches or is similar to part name', () => {
  const exactMatchHtml = renderMarketplaceProductCard({
    id: 'p-exact',
    category: 'cooling_system',
    subcategory: 'coolant_expansion_tank',
    partName: 'قربة مياه رادياتير',
    make: 'hyundai',
    model: 'elantra',
    year: '2019-2020',
    price: 10000
  }, { lang: 'ar' });
  assert.equal(exactMatchHtml.includes('data-part-position-badge'), false);
  assert.ok(exactMatchHtml.includes('دورة مياه وتبريد'));

  const similarTitleHtml = renderMarketplaceProductCard({
    id: 'p-similar',
    category: 'cooling_system',
    subcategory: 'coolant_expansion_tank',
    partName: 'قربة مياه الردياتير هيونداي إلنترا 2019',
    price: 1200
  }, { lang: 'ar' });
  assert.equal(similarTitleHtml.includes('data-part-position-badge'), false);

  const partialWithPosHtml = renderMarketplaceProductCard({
    id: 'p-pos',
    category: 'lights_mirrors',
    subcategory: 'headlight',
    position: 'right',
    partName: 'كشاف أمامي النترا 2018',
    price: 2500
  }, { lang: 'ar' });
  assert.ok(partialWithPosHtml.includes('data-part-position-badge'));
  assert.match(partialWithPosHtml, /data-part-position-badge[^>]*>يمين</);

  const distinctPartHtml = renderMarketplaceProductCard({
    id: 'p-distinct',
    category: 'cooling_system',
    subcategory: 'coolant_expansion_tank',
    partName: 'خزان تبريد مستعمل أصلي',
    price: 900
  }, { lang: 'ar' });
  assert.ok(distinctPartHtml.includes('data-part-position-badge'));
  assert.ok(distinctPartHtml.includes('قربة مياه رادياتير'));
});
