import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  LISTING_PAGE_SIZE,
  applyListingTopFilters,
  buildPostgrestContainsOrClause,
  computeListingFacets,
  listingMatchesGovernorate,
  normalizeListingFilters,
  resolveListingGovernorateId,
  sortListingCandidates
} from '../src/features/listings/listing-query.js';
import { buildSearchCandidatePlan, filterParts } from '../src/features/listings/parts-search.js';
import { resolveCacheControl } from '../server.js';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

function item(overrides = {}) {
  return {
    id: 'id-1',
    partName: 'دينامو',
    make: 'hyundai',
    model: 'elantra',
    year: '2018',
    category: 'electrical',
    subcategory: 'alternator',
    price: 1000,
    sellerId: 'seller-1',
    sellerName: 'تاجر واحد',
    sellerLocation: 'القاهرة، مدينة نصر',
    sellerIsVerified: true,
    partType: 'used',
    conditionGrade: 'good',
    photoUrls: ['https://cdn.example.com/a.jpg'],
    createdAt: '2026-12-01T00:00:00Z',
    ...overrides
  };
}

test('listing page size defaults to 24 and filters normalize', () => {
  assert.equal(LISTING_PAGE_SIZE, 24);
  const filters = normalizeListingFilters({
    sort: 'bogus',
    yearFrom: '2020',
    yearTo: '2015',
    minPrice: '500',
    maxPrice: '100',
    favourites: '1',
    governorate: 'cairo'
  });
  assert.equal(filters.sort, 'recommended');
  assert.equal(filters.yearFrom, '2015');
  assert.equal(filters.yearTo, '2020');
  assert.equal(filters.minPrice, 100);
  assert.equal(filters.maxPrice, 500);
  assert.equal(filters.favouritesOnly, true);
  assert.equal(filters.governorate, 'cairo');
});

test('year range matches listing year ranges and lists', () => {
  const listings = [
    item({ id: 'a', year: '2014-2019' }),
    item({ id: 'b', year: '2022' }),
    item({ id: 'c', year: '2010, 2012' })
  ];
  const matched = filterParts(listings, { yearFrom: '2018', yearTo: '2020' });
  assert.deepEqual(matched.map(x => x.id), ['a']);
});

test('search candidate plan expands synonyms and typo variants, bounded', () => {
  const plan = buildSearchCandidatePlan('دينامو النترا');
  assert.ok(plan.tokens.length >= 2);
  const all = plan.tokens.flatMap(t => t.variants);
  assert.ok(all.some(v => v.includes('مولد')), 'synonym مولد included');
  for (const token of plan.tokens) assert.ok(token.variants.length <= 48);
  const typo = buildSearchCandidatePlan('دينمو');
  assert.ok(typo.tokens[0].variants.length > 1);
});

test('postgrest clause escapes pattern breakers', () => {
  const clause = buildPostgrestContainsOrClause(['part_name'], ['a,b(c)"d%']);
  assert.ok(!clause.includes('a,b'));
  assert.equal(clause, 'part_name.ilike."%a b c d%"');
  assert.equal(buildPostgrestContainsOrClause(['part_name'], ['']), '');
});

test('governorate resolution uses real location text only', () => {
  assert.equal(resolveListingGovernorateId(item()), 'cairo');
  assert.equal(resolveListingGovernorateId(item({ sellerLocation: 'الجيزة، فيصل' })), 'giza');
  assert.equal(resolveListingGovernorateId(item({ sellerLocation: 'المنصورة' })), 'dakahlia');
  assert.equal(resolveListingGovernorateId(item({ sellerLocation: '' })), '');
  assert.equal(listingMatchesGovernorate(item(), 'cairo'), true);
  assert.equal(listingMatchesGovernorate(item(), 'giza'), false);
  assert.equal(listingMatchesGovernorate(item(), 'not-a-place'), false);
});

test('top filters: governorate, favourites, price excludes no-price', () => {
  const listings = [
    item({ id: 'a' }),
    item({ id: 'b', sellerLocation: 'الجيزة', price: null }),
    item({ id: 'c', sellerLocation: 'الجيزة', price: 500 })
  ];
  assert.deepEqual(
    applyListingTopFilters(listings, { governorate: 'giza' }).map(x => x.id),
    ['b', 'c']
  );
  assert.deepEqual(
    applyListingTopFilters(listings, { favouritesOnly: true }, { favouriteIds: ['c'] }).map(x => x.id),
    ['c']
  );
  assert.deepEqual(
    applyListingTopFilters(listings, { minPrice: 100 }).map(x => x.id),
    ['a', 'c']
  );
});

test('facets count real options from the base pool', () => {
  const facets = computeListingFacets([
    item({ id: 'a' }),
    item({ id: 'b', partType: 'new', conditionGrade: '', sellerLocation: 'الجيزة', sellerIsVerified: false, photoUrls: [] }),
    item({ id: 'c', conditionGrade: 'perfect' })
  ], { favouriteIds: ['a'] });
  assert.equal(facets.total, 3);
  assert.equal(facets.partType.used, 2);
  assert.equal(facets.partType.new, 1);
  assert.equal(facets.conditionGrade.perfect, 1);
  assert.equal(facets.governorate.cairo, 2);
  assert.equal(facets.governorate.giza, 1);
  assert.equal(facets.verified, 2);
  assert.equal(facets.photos, 2);
  assert.equal(facets.favourites, 1);
  assert.equal(facets.seller['seller-1'].count, 3);
});

test('sorts: newest, photos first, no-price last both price directions', () => {
  const listings = [
    item({ id: 'old-photo', price: 300, createdAt: '2026-01-01T00:00:00Z' }),
    item({ id: 'new-nophoto', price: null, createdAt: '2026-12-10T00:00:00Z', photoUrls: [] }),
    item({ id: 'mid-photo', price: 100, createdAt: '2026-06-01T00:00:00Z' })
  ];
  assert.deepEqual(
    sortListingCandidates(listings, { sortBy: 'newest' }).map(x => x.id),
    ['new-nophoto', 'mid-photo', 'old-photo']
  );
  assert.deepEqual(
    sortListingCandidates(listings, { sortBy: 'photos_first' }).map(x => x.id),
    ['mid-photo', 'old-photo', 'new-nophoto']
  );
  assert.deepEqual(
    sortListingCandidates(listings, { sortBy: 'price_asc' }).map(x => x.id),
    ['mid-photo', 'old-photo', 'new-nophoto']
  );
  assert.deepEqual(
    sortListingCandidates(listings, { sortBy: 'price_desc' }).map(x => x.id),
    ['old-photo', 'mid-photo', 'new-nophoto']
  );
});

test('cache policy: versioned assets and icons immutable, listing modules no-cache', () => {
  assert.match(resolveCacheControl('/app.css?v=156'), /immutable/);
  assert.match(resolveCacheControl('/seller-app-icon.png'), /immutable/);
  assert.equal(resolveCacheControl('/src/features/listings/listing-data.js'), 'no-cache');
  assert.equal(resolveCacheControl('/app.css'), 'no-cache');
});

test('listing page wiring: server page fetch, lazy search, honest meta, 44px targets', async () => {
  const html = `${await read('../listing_page/code.html')}\n${await read('../src/features/listings/listing-page.page.js')}`;
  assert.match(html, /fetchListingPage/);
  assert.doesNotMatch(html, /fetchApprovedListings/);
  assert.match(html, /import\("\/src\/features\/listings\/search-bar-enhanced\.js"\)/);
  assert.doesNotMatch(html, /import \{ attachEnhancedSearchBar \}/);
  assert.doesNotMatch(html, /تجار القاهرة الكبرى المعتمدين بضمان/);
  assert.doesNotMatch(html, /ضمان تجربة 14 يوماً/);
  assert.match(html, /display=swap/);
  assert.doesNotMatch(html, /display=block/);
  assert.match(html, /id="filter-year-from"/);
  assert.match(html, /id="top-filter-governorate"/);
  assert.match(html, /id="top-filter-favourites-btn"/);
  assert.match(html, /value="newest"/);
  assert.match(html, /value="photos_first"/);
  assert.match(html, /الترتيب: الأنسب/);
  assert.match(html, /id="recently-viewed-section"/);
  assert.match(html, /id="compare-bar"/);
  assert.match(html, /sticky top-\[calc\(env\(safe-area-inset-top\)/);
  assert.doesNotMatch(html, /id="listing-top-filter-bar"/);
  const chips = html.slice(html.indexOf('id="listing-quick-chips"'), html.indexOf('id="listings-container"'));
  assert.doesNotMatch(chips, /min-h-\[(30|34|36|38)px\]/);
});

test('listing data layer: slim candidates, exact verification, page-only cards', async () => {
  const src = await read('../src/features/listings/listing-data.js');
  assert.match(src, /\.range\(from, from \+ CANDIDATE_BATCH_SIZE - 1\)/);
  assert.match(src, /fetchListingCardsByIds\(realIds\)/);
  assert.doesNotMatch(src, /seller_contact/);
  assert.match(src, /buildSearchCandidatePlan/);
  const staticAssets = await read('../src/shared/server/static-assets.js');
  for (const mod of ['listing-data.js', 'listing-query.js', 'listing-library.js', 'listing-top-filters.js']) {
    assert.ok(staticAssets.includes(mod), `server serves /src/lib/${mod}`);
  }
  const client = await read('../src/features/listings/listings-api.js');
  const cardSelect = client.slice(client.indexOf('const LISTING_CARD_SELECT'), client.indexOf('const LISTING_SELECT_TIERS'));
  assert.doesNotMatch(cardSelect, /seller_contact/);
  assert.doesNotMatch(cardSelect, /\bphone\b/);
});
