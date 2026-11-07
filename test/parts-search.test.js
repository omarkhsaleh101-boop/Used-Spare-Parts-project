import test from 'node:test';
import assert from 'node:assert/strict';
import { filterParts, partCategories } from '../parts-search.js';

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
  assert.deepEqual(filterParts(listings, { part: 'gearbox' }), []);
  const allParts = partCategories.flatMap(category => category.parts);
  assert.equal(new Set(allParts.map(part => part.id)).size, allParts.length);
});
