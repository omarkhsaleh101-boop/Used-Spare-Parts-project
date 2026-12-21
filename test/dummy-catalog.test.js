import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  augmentListingsWithDummyCatalog,
  getDummyListingById,
  getSiblingDummyListings,
  isDummyCatalogEnabled,
  setDummyCatalogEnabledForTests
} from '../src/features/listings/dummy-catalog.js';
import { filterParts } from '../src/features/listings/parts-search.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('virtual dummy catalog is OFF by default so production never shows fake parts', () => {
  assert.equal(isDummyCatalogEnabled(), false);
  assert.deepEqual(augmentListingsWithDummyCatalog([], { make: 'toyota', model: 'corolla_e170' }), []);
  assert.equal(getDummyListingById('dummy-v2__toyota__corolla_e170__2020__c0__s0__n1'), null);
  setDummyCatalogEnabledForTests(true);
});

test('augmentListingsWithDummyCatalog guarantees 5 products for Nissan Sunny N17 2025 كهرباء دينامو', () => {
  const filters = {
    make: 'nissan',
    model: 'sunny_n17',
    year: '2025',
    category: 'كهرباء',
    part: 'دينامو'
  };
  const results = augmentListingsWithDummyCatalog([], filters);
  assert.equal(results.length, 5);

  const sellers = new Set(results.map(r => r.sellerId));
  assert.equal(sellers.size, 5, 'should return 5 distinct sellers');

  // Every generated product must satisfy filterParts cleanly
  const matched = filterParts(results, filters);
  assert.equal(matched.length, 5, 'all 5 dummy products must match filterParts');

  // Deterministic detail reconstruction & sibling alternative offers
  const detail = getDummyListingById(results[0].id);
  assert.ok(detail);
  assert.equal(detail.id, results[0].id);
  assert.equal(detail.price, results[0].price);
  assert.equal(detail.sellerName, results[0].sellerName);

  const siblings = getSiblingDummyListings(results[0].id);
  assert.equal(siblings.length, 4);
  assert.ok(siblings.every(s => s.id !== results[0].id));
});

test('augmentListingsWithDummyCatalog covers all makes, models, and years 1980-2027', () => {
  const scenarios = [
    { make: 'bmw', model: 'x5', year: '2027', category: 'فرامل', part: 'دسكات فرامل' },
    { make: 'mercedes_benz', model: 'c180', year: '1999', category: 'تكييف', part: 'كمبروسر تكييف' },
    { make: 'toyota', model: 'corolla_e170', year: '1980', category: 'محرك', part: 'طرمبة زيت' },
    { make: 'byd', model: 'f3', year: '2012' },
    { make: 'audi', year: '2026' },
    { year: '1988' }
  ];

  for (const filters of scenarios) {
    const results = augmentListingsWithDummyCatalog([], filters);
    assert.ok(results.length >= 5, `expected >= 5 results for ${JSON.stringify(filters)}, got ${results.length}`);
    const matched = filterParts(results, filters);
    assert.ok(matched.length >= 5, `expected >= 5 filterParts matches for ${JSON.stringify(filters)}, got ${matched.length}`);
  }
});

test('augmentListingsWithDummyCatalog keeps real database listings first', () => {
  const realListing = {
    id: '11111111-1111-4111-8111-111111111111',
    sellerId: '442e0524-e36a-42d5-bc41-58eed6e145fd',
    partName: 'دينامو نيسان صني أصلي حقيقي',
    make: 'nissan',
    model: 'sunny_n17',
    year: '2025',
    category: 'كهرباء',
    subcategory: 'دينامو',
    price: 3900,
    status: 'approved',
    isAvailable: true
  };
  const results = augmentListingsWithDummyCatalog([realListing], {
    make: 'nissan',
    model: 'sunny_n17',
    year: '2025',
    category: 'كهرباء',
    part: 'دينامو'
  });
  assert.equal(results[0].id, realListing.id);
  assert.ok(results.length >= 5);
});

test('locales/en.json translates كل الانواع and كل الأنواع to All Types', () => {
  const dict = JSON.parse(fs.readFileSync(path.join(rootDir, 'locales', 'en.json'), 'utf8'));
  assert.equal(dict['كل الانواع'], 'All Types');
  assert.equal(dict['كل الأنواع'], 'All Types');
});

test('augmentListingsWithDummyCatalog handles partial Arabic, colloquial, bilingual, and vehicle+part text queries', () => {
  // Exact user scenario: searching "ذراع مساحات" should match BOTH internal stalk and external wiper arm
  const wiperResults = augmentListingsWithDummyCatalog([], { queryText: 'ذراع مساحات' });
  assert.ok(wiperResults.length >= 6, `expected >= 6 wiper arm/stalk listings, got ${wiperResults.length}`);
  const wiperSubcats = new Set(wiperResults.map(r => r.subcategory));
  assert.ok(wiperSubcats.has('ذراع مساحات داخلي (عصا)'), 'should include internal wiper stalk');
  assert.ok(wiperSubcats.has('ذراع مساحات خارجي'), 'should include external wiper arm');
  assert.equal(filterParts(wiperResults, { queryText: 'ذراع مساحات' }).length, wiperResults.length);

  // Colloquial Egyptian spelling "دراع مساحات" should also return matching listings
  const colloquialResults = augmentListingsWithDummyCatalog([], { queryText: 'دراع مساحات' });
  assert.ok(colloquialResults.length >= 6);

  // Combined part + vehicle + year query should return matching Toyota Corolla 2018 wiper listings
  const combinedResults = augmentListingsWithDummyCatalog([], { queryText: 'ذراع مساحات كورولا 2018' });
  assert.ok(combinedResults.length >= 5);
  assert.ok(combinedResults.every(r => r.make === 'toyota'));
  assert.equal(filterParts(combinedResults, { year: '2018' }).length, combinedResults.length);
  assert.ok(combinedResults.every(r => r.partName.includes('ذراع مساحات')));

  // English search alias query
  const englishResults = augmentListingsWithDummyCatalog([], { queryText: 'wiper arm' });
  assert.ok(englishResults.length >= 5);

  // Gibberish query must never fabricate unrelated dummy listings (even with a vehicle filter active)
  assert.deepEqual(augmentListingsWithDummyCatalog([], { queryText: 'xyznotapart999' }), []);
  assert.deepEqual(augmentListingsWithDummyCatalog([], { make: 'toyota', queryText: 'xyznotapart999' }), []);
});

