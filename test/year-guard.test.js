import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  assessListingYears,
  fitmentYears,
  fitmentYearLabel,
  groupYearMismatches,
  listingYearError,
  matchesListingYear
} from '../src/lib/year-guard.js';
import { getModelGenerationYearRange } from '../src/features/listings/vehicle-catalog.js';
import { validateImportRow } from '../src/features/seller/csv-import.js';
import { validateDraftForPublish } from '../src/features/seller/bulk-photo-listing.js';
import { listingFitsSavedCar } from '../src/features/visual-finder/saved-car.js';
import { deriveSellerVehiclesFromListings } from '../src/features/seller/seller-specialties.js';
import { computeModerationHints } from '../src/features/admin/moderation-queue.js';
import { filterParts } from '../src/features/listings/parts-search.js';
import { PRODUCT_CATEGORIES } from '../src/shared/lib/product-categories.js';

const NOW = { currentYear: 2026 };

test('generation ranges come from the catalog', () => {
  assert.deepEqual(getModelGenerationYearRange('toyota', 'corolla_e150'), { min: 2008, max: 2013, slug: 'corolla_e150' });
  assert.deepEqual(getModelGenerationYearRange('nissan', 'sunny_n16'), { min: 1998, max: 2012, slug: 'sunny_n16' });
  assert.equal(getModelGenerationYearRange('toyota', 'unknown_model_xyz'), null);
});

test('live wrong years are flagged: E150 and N16 with 2015-2027', () => {
  for (const [make, model] of [['toyota', 'corolla_e150'], ['nissan', 'sunny_n16']]) {
    const a = assessListingYears({ make, model, year: '2015-2027' }, NOW);
    assert.equal(a.ok, false);
    assert.deepEqual(a.validYears, []);
    assert.match(a.error, /مش مناسبة لجيل/);
  }
  assert.equal(assessListingYears({ make: 'toyota', model: 'corolla_e150', year: '2008-2013' }, NOW).ok, true);
  assert.equal(assessListingYears({ make: 'toyota', model: 'corolla_e150', year: '2011' }, NOW).ok, true);
  // Partial overlap: valid subset kept for fitment, write still blocked.
  const partial = assessListingYears({ make: 'toyota', model: 'corolla_e150', year: '2012-2016' }, NOW);
  assert.equal(partial.ok, false);
  assert.deepEqual(partial.validYears, [2012, 2013]);
});

test('future years: next model year allowed, beyond blocked', () => {
  assert.equal(listingYearError({ make: 'hyundai', model: 'elantra_cn7', year: '2027' }, NOW), null);
  assert.match(listingYearError({ make: 'hyundai', model: 'elantra_cn7', year: '2028' }, NOW), /لسه مجتش|مش مناسبة/);
  assert.match(listingYearError({ make: 'unknown', model: 'whatever', year: '2035' }, NOW), /لسه مجتش/);
  assert.match(listingYearError({ make: 'unknown', model: 'whatever', year: '1975' }, NOW), /1980/);
  // Unknown model: sanity only.
  assert.equal(listingYearError({ make: 'unknown', model: 'whatever', year: '2015-2020' }, NOW), null);
});

test('fitment matching ignores out-of-generation years', () => {
  const wrong = { make: 'toyota', model: 'corolla_e150', year: '2015-2027' };
  assert.deepEqual(fitmentYears(wrong, NOW), []);
  assert.equal(matchesListingYear(wrong, '2020', NOW), false);
  assert.equal(fitmentYearLabel(wrong, NOW), '');
  const right = { make: 'toyota', model: 'corolla_e150', year: '2010-2013' };
  assert.equal(matchesListingYear(right, '2012', NOW), true);
  assert.equal(fitmentYearLabel(right, NOW), '2010-2013');
});

test('buyer year filter and fits-my-car exclude wrong-year listings', () => {
  const listings = [
    { id: '1', partName: 'فانوس', make: 'toyota', model: 'corolla_e150', year: '2015-2027', category: 'lighting', subcategory: 'headlight' },
    { id: '2', partName: 'فانوس', make: 'toyota', model: 'corolla_e150', year: '2010-2013', category: 'lighting', subcategory: 'headlight' }
  ];
  const byYear = filterParts(listings, { make: 'toyota', model: 'corolla_e150', year: '2020' });
  assert.equal(byYear.length, 0);
  const byRange = filterParts(listings, { make: 'toyota', model: 'corolla_e150', yearFrom: '2015', yearTo: '2027' });
  assert.equal(byRange.length, 0);
  const byGoodYear = filterParts(listings, { make: 'toyota', model: 'corolla_e150', year: '2012' });
  assert.deepEqual(byGoodYear.map(l => l.id), ['2']);
  assert.equal(listingFitsSavedCar(listings[0], { make: 'toyota', model: 'corolla_e150', year: '2020' }), false);
  assert.equal(listingFitsSavedCar(listings[1], { make: 'toyota', model: 'corolla_e150', year: '2012' }), true);
  // No year filter: wrong-year listing still displays.
  assert.equal(filterParts(listings, { make: 'toyota', model: 'corolla_e150' }).length, 2);
});

test('import validation flags generation mismatch rows', () => {
  const base = { partName: 'فانوس', make: 'toyota', model: 'corolla_e150', category: 'lighting', subcategory: 'headlight', position: 'front_left' };
  const bad = validateImportRow({ ...base, year: '2015-2027' });
  assert.equal(bad.isValid, false);
  assert.ok(bad.errors.some(e => e.includes('مش مناسبة لجيل')));
  const good = validateImportRow({ ...base, year: '2010-2013' });
  assert.ok(!good.errors.some(e => e.includes('مش مناسبة')));
});

test('bulk draft publish blocked on wrong years, draft itself allowed', () => {
  const [someCategory, someParts] = Object.entries(PRODUCT_CATEGORIES).find(([, parts]) => parts.length > 0);
  const draft = {
    partName: 'فانوس', price: '', category: someCategory, subcategory: someParts[0],
    position: '', make: 'nissan', model: 'sunny_n16', year: '2015-2027',
    partType: 'used', conditionGrade: 'good', confidence: 'high', engineCC: '1600'
  };
  const check = validateDraftForPublish(draft);
  assert.equal(check.ok, false);
  assert.ok(check.errors.some(e => e.includes('مش مناسبة لجيل')));
  assert.equal(validateDraftForPublish({ ...draft, year: '2005-2010' }).ok, true);
});

test('seller specialty years clamped to generation', () => {
  const listings = [{
    make: 'toyota', model: 'corolla_e150', year: '2015-2027',
    status: 'approved', is_available: true, seller_verified: true
  }];
  const derived = deriveSellerVehiclesFromListings(listings, { requireVerifiedActive: false });
  const toyota = derived.stockedVehicles.find(v => v.makeSlug === 'toyota');
  assert.deepEqual(toyota.years, []);
  const e150 = toyota.models.find(m => m.modelSlug === 'corolla_e150');
  assert.deepEqual(e150.years, []);
});

test('admin grouping + moderation hint flag mismatches', () => {
  const listings = [
    { id: 'a', seller_id: 's1', seller_name: 'Demo Store', make: 'nissan', model: 'sunny_n16', year: '2015-2027', part_name: 'باب', status: 'approved' },
    { id: 'b', seller_id: 's1', seller_name: 'Demo Store', make: 'nissan', model: 'sunny_n16', year: '2015-2027', part_name: 'رفرف', status: 'approved' },
    { id: 'c', seller_id: 's2', seller_name: 'Omar', make: 'toyota', model: 'corolla_e150', year: '2010-2013', part_name: 'فانوس', status: 'approved' }
  ];
  const grouped = groupYearMismatches(listings, NOW);
  assert.equal(grouped.total, 2);
  assert.equal(grouped.groups.length, 1);
  assert.equal(grouped.groups[0].count, 2);
  assert.deepEqual(grouped.groups[0].generation, { min: 1998, max: 2012 });
  const { listingHints } = computeModerationHints({ listings, sellers: [] });
  assert.ok((listingHints.get('a') || []).some(h => h.type === 'year_mismatch'));
  assert.ok(!(listingHints.get('c') || []).some(h => h.type === 'year_mismatch'));
});

test('write/read/admin wiring present in source', () => {
  const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('src/features/listings/listings-api.js'), /listingYearError/);
  assert.match(read('src/features/admin/server/admin.routes.js'), /groupYearMismatches/);
  assert.match(read('admin/code.html'), /moderation-year-mismatches/);
  assert.match(read('sw.js'), /seller-app-shell-v183/);
});
