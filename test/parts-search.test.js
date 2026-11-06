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

test('invalid or inconsistent category and part IDs never silently return all results', () => {
  assert.deepEqual(filterParts(listings, { category: 'unknown' }), []);
  assert.deepEqual(filterParts(listings, { category: 'ac', part: 'gearbox' }), []);
  assert.deepEqual(filterParts(listings, { part: 'gearbox' }), []);
  const allParts = partCategories.flatMap(category => category.parts);
  assert.equal(new Set(allParts.map(part => part.id)).size, allParts.length);
});
