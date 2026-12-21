import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  buildCustomRequestHref,
  filterParts,
  getTokenVariants,
  normalizeSearchValue,
  stripArabicArticle
} from '../src/features/listings/parts-search.js';

const listings = [
  { id: 'lamp', partName: 'كشاف أمامي', make: 'Toyota', model: 'Corolla', year: '2018' },
  { id: 'alt', partName: 'مولد كهرباء', make: 'Kia', model: 'Cerato', year: '2016' },
  { id: 'gear', partName: 'فتيس أوتوماتيك', make: 'Hyundai', model: 'Elantra', year: '2014' },
  { id: 'rad', partName: 'رادياتير مياه', make: 'Nissan', model: 'Sunny', year: '2020' },
  { id: 'mirror', partName: 'مرآة جانبية', make: 'Toyota', model: 'Corolla', year: '2018' }
];
const ids = (items) => items.map((item) => item.id);

test('normalization folds hamza forms, ة/ه, ي/ى, diacritics and Arabic-Indic digits', () => {
  assert.equal(normalizeSearchValue('مرآة'), normalizeSearchValue('مراه'));
  assert.equal(normalizeSearchValue('مسؤول'), normalizeSearchValue('مسوول'));
  assert.equal(normalizeSearchValue('سائل'), normalizeSearchValue('سايل'));
  assert.equal(normalizeSearchValue('كَبَّاس'), 'كباس');
  assert.equal(normalizeSearchValue('موديل ٢٠١٨'), 'موديل 2018');
  assert.equal(normalizeSearchValue('فتى'), normalizeSearchValue('فتي'));
});

test('ال prefix is stripped for matching but short names stay intact', () => {
  assert.equal(stripArabicArticle('الفانوس'), 'فانوس');
  assert.equal(stripArabicArticle('النترا'), 'النترا');
  assert.ok(getTokenVariants('الفانوس').includes('كشاف'));
  assert.deepEqual(ids(filterParts(listings, { queryText: 'الفانوس' })), ['lamp']);
});

test('Egyptian synonyms match in both directions', () => {
  assert.deepEqual(ids(filterParts(listings, { queryText: 'فانوس' })), ['lamp']);
  assert.deepEqual(ids(filterParts(listings, { queryText: 'دينامو' })), ['alt']);
  assert.deepEqual(ids(filterParts(listings, { queryText: 'جيربوكس' })), ['gear']);
  assert.deepEqual(ids(filterParts(listings, { queryText: 'ردياتير' })), ['rad']);
  assert.deepEqual(ids(filterParts(listings, { queryText: 'مراية' })), ['mirror']);
  assert.deepEqual(ids(filterParts(listings, { queryText: 'alternator' })), ['alt']);
});

test('typos still find the part, ranked below exact and synonym matches', () => {
  assert.deepEqual(ids(filterParts(listings, { queryText: 'كشساف' })), ['lamp']);
  assert.deepEqual(ids(filterParts(listings, { queryText: 'ديناموا' })), ['alt']);

  const ranked = [
    { id: 'fuzzy', partName: 'كشساف أمامي', make: 'Kia', model: 'Rio', year: '2019' },
    { id: 'synonym', partName: 'فانوس أمامي', make: 'Kia', model: 'Rio', year: '2019' },
    { id: 'exact', partName: 'كشاف أمامي', make: 'Kia', model: 'Rio', year: '2019' }
  ];
  // Query كشاف: exact name first, synonym (فانوس) next, typo-only listing last.
  assert.deepEqual(ids(filterParts(ranked, { queryText: 'كشاف' })), ['exact', 'synonym', 'fuzzy']);
});

test('exact search is unchanged and unrelated queries stay empty', () => {
  assert.deepEqual(ids(filterParts(listings, { queryText: 'كشاف أمامي' })), ['lamp']);
  assert.deepEqual(ids(filterParts(listings, { queryText: 'بطارية' })), []);
});

test('custom-request handoff href prefills car and part', () => {
  const href = buildCustomRequestHref({
    make: 'Toyota', model: 'Corolla', year: '2018', queryText: 'فانوس شمال'
  });
  const url = new URL(href, 'https://example.test');
  assert.equal(url.hash, '#custom-request-section');
  assert.equal(url.searchParams.get('car'), 'Toyota Corolla 2018');
  assert.equal(url.searchParams.get('make'), 'Toyota');
  assert.equal(url.searchParams.get('part'), 'فانوس شمال');
  assert.equal(buildCustomRequestHref({}), '/#custom-request-section');
});

test('search dropdown offers the custom-request handoff on no matches', async () => {
  const src = await readFile(new URL('../src/features/listings/search-bar-enhanced.js', import.meta.url), 'utf8');
  assert.match(src, /custom-request/);
  assert.match(src, /buildCustomRequestHref/);
  assert.match(src, /مش لاقيها؟/);
});
