import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { filterParts, partCategories } from '../parts-search.js';
import { getCategories, getSubcategories } from '../product-categories.js';

const listings = [
  { id: 'a', partName: 'إسكترا دركسيون كهرباء', make: 'Toyota', model: 'Corolla', year: '2016', partNumber: 'EPS-5' },
  { id: 'b', partName: 'Steering rack', make: 'toyota', model: 'Corolla', year: '2015' },
  { id: 'c', partName: 'كباس تكييف', make: 'kia', model: 'cerato', year: '2016' },
  { id: 'd', partName: 'فتيس أوتوماتيك', make: 'hyundai', model: 'elantra', year: '2014' },
  { id: 'e', partName: 'قطعة غير مصنفة', make: 'kia', model: 'cerato', year: '2016' }
];
const ids = items => items.map(item => item.id);

test('filters vehicle, category and part together using Arabic and English aliases', () => {
  assert.deepEqual(ids(filterParts(listings, { category: 'steering-suspension', part: 'steering-rack' })), ['a', 'b']);
  assert.deepEqual(ids(filterParts(listings, { make: 'TOYOTA', model: 'corolla', year: '2016', category: 'steering-suspension', part: 'steering-rack' })), ['a']);
  assert.deepEqual(ids(filterParts(listings, { category: 'ac' })), ['c']);
  assert.deepEqual(ids(filterParts(listings, { category: 'transmission' })), ['d']);
  assert.deepEqual(ids(filterParts(listings, { make: 'kia' })), ['c', 'e']);
});

test('filters using canonical Arabic product categories and subcategories', () => {
  // Filtering legacy listings by canonical Arabic category
  assert.deepEqual(ids(filterParts(listings, { category: 'عفشة' })), ['a', 'b']);
  assert.deepEqual(ids(filterParts(listings, { category: 'تكييف' })), ['c']);
  assert.deepEqual(ids(filterParts(listings, { category: 'ناقل الحركة (جير)' })), ['d']);
  assert.deepEqual(ids(filterParts(listings, { category: 'عفشة', part: 'دركسيون (جريدة)' })), ['a', 'b']);

  // Listings with explicit category and subcategory attributes
  const catalogListings = [
    { id: 'cat1', partName: 'كمبروسر تكييف نيسان صني', category: 'تكييف', subcategory: 'كمبروسر تكييف', make: 'Nissan', model: 'Sunny', year: '2019' },
    { id: 'cat2', partName: 'مساعدين أمامي أصلي', category: 'عفشة', subcategory: 'مساعدين أمامي', make: 'Toyota', model: 'Corolla', year: '2018' },
    { id: 'cat3', partName: 'طقم تيل فرامل أمامي كوري', category: 'فرامل', subcategory: 'تيل فرامل أمامي', make: 'Kia', model: 'Cerato', year: '2017' }
  ];

  assert.deepEqual(ids(filterParts(catalogListings, { category: 'تكييف' })), ['cat1']);
  assert.deepEqual(ids(filterParts(catalogListings, { category: 'تكييف', part: 'كمبروسر تكييف' })), ['cat1']);
  assert.deepEqual(ids(filterParts(catalogListings, { category: 'عفشة', part: 'مساعدين أمامي' })), ['cat2']);
  assert.deepEqual(ids(filterParts(catalogListings, { category: 'فرامل', part: 'تيل فرامل أمامي' })), ['cat3']);
  assert.deepEqual(ids(filterParts(catalogListings, { category: 'فرامل', part: 'كمبروسر تكييف' })), []);
});

test('combines text search and exact year with structured filters', () => {
  assert.deepEqual(ids(filterParts(listings, { category: 'steering-suspension', queryText: 'eps-5' })), ['a']);
  assert.deepEqual(ids(filterParts(listings, { year: '16' })), []);
  assert.deepEqual(ids(filterParts(listings, { queryText: 'اسكترا' })), ['a']);
  assert.equal(filterParts(listings).length, listings.length);
  assert.equal(filterParts(listings, { make: 'all', model: 'all', year: 'all' }).length, listings.length);
});

test('matches parts with year ranges and multi-year lists when searching by single year', () => {
  const multiYearListings = [
    { id: 'r1', partName: 'اسكترا دركسيون', make: 'toyota', model: 'corolla', year: '2014-2019' },
    { id: 'r2', partName: 'مساعدين أمامي', make: 'toyota', model: 'corolla', year: '2017 - 2021' },
    { id: 'l1', partName: 'كباس تكييف', make: 'toyota', model: 'corolla', year: '2013, 2016, 2019' },
    { id: 's1', partName: 'دينامو', make: 'toyota', model: 'corolla', year: '2016' }
  ];

  // Year 2016 should match r1 (2014-2019), l1 (2013, 2016, 2019), and s1 (2016)
  assert.deepEqual(ids(filterParts(multiYearListings, { year: '2016' })), ['r1', 'l1', 's1']);

  // Year 2014 should match r1 only
  assert.deepEqual(ids(filterParts(multiYearListings, { year: '2014' })), ['r1']);

  // Year 2018 should match r1 and r2
  assert.deepEqual(ids(filterParts(multiYearListings, { year: '2018' })), ['r1', 'r2']);

  // Year 2022 matches none
  assert.deepEqual(ids(filterParts(multiYearListings, { year: '2022' })), []);
});

test('invalid or inconsistent category and part IDs never silently return all results', () => {
  assert.deepEqual(filterParts(listings, { category: 'unknown' }), []);
  assert.deepEqual(filterParts(listings, { category: 'ac', part: 'gearbox' }), []);
  assert.deepEqual(filterParts(listings, { category: 'تكييف', part: 'مقصات' }), []);
  assert.deepEqual(filterParts(listings, { part: 'gearbox' }), []);
  assert.deepEqual(filterParts(listings, { part: 'مساعدين أمامي' }), []);
  const allParts = partCategories.flatMap(category => category.parts);
  assert.equal(new Set(allParts.map(part => part.id)).size, allParts.length);

  // Validate all canonical product categories have subcategories
  const categories = getCategories();
  assert.ok(categories.length >= 20);
  for (const cat of categories) {
    const subs = getSubcategories(cat);
    assert.ok(Array.isArray(subs) && subs.length > 0, `Category ${cat} should have subcategories`);
  }
});

test('product listing and search services avoid N+1 query bottlenecks via batching, relational joins, and shared fetch caching', async () => {
  const supabaseClientJs = await readFile(new URL('../supabase-client.js', import.meta.url), 'utf8');
  const partsSearchUiJs = await readFile(new URL('../parts-search-ui.js', import.meta.url), 'utf8');
  const listingPageHtml = await readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8');

  // Verify batchImportListings uses bulk .upsert() and listings queries use PostgREST relational joins
  assert.match(supabaseClientJs, /\.upsert\(/, 'supabase-client.js uses bulk PostgREST upsert');
  assert.match(supabaseClientJs, /LISTING_WITH_SELLER_SELECT/, 'supabase-client.js uses relational join select for listings');
  assert.match(supabaseClientJs, /export function invalidateApprovedListingsCache\(\)/, 'supabase-client.js exports cache invalidation');
  assert.match(supabaseClientJs, /dedupeInFlight\('approved-listings'/, 'supabase-client.js deduplicates concurrent approved listings queries');

  // Verify parts-search-ui.js shares a single lightweight fetchAvailableVehicleOptions promise across all search forms
  assert.match(partsSearchUiJs, /const sharedListingsPromise = forms\.length > 0 \? fetchAvailableVehicleOptions\(\) : null;/);

  // Verify listing_page filters already loaded listings on search submit instead of re-querying the database
  assert.match(listingPageHtml, /if \(hasLoadedListings\) \{\s*filterLoadedListings\(\);/);
});
