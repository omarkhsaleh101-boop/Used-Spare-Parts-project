import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  POPULAR_MAKE_SLUGS,
  VEHICLE_YEAR_MAX,
  VEHICLE_YEAR_MIN,
  getVehicleYears,
  normalizeVehicleSearchText,
  findNormalizedMatchRange,
  getAllMakes,
  getMakeBySlug,
  getModelsForMake,
  getAllModelsWithMake,
  getPopularMakes,
  getOtherMakes,
  resolveCanonicalMake,
  resolveCanonicalModel,
  resolveCanonicalVehicle,
  getMakeLabel,
  getModelLabel,
  formatVehicleDisplay,
  buildDefaultPartName,
  resolvePartName,
  getMakeQueryVariants,
  getModelQueryVariants,
  matchesVehicleMake,
  matchesVehicleModel,
  searchMakes,
  searchModels
} from '../src/features/listings/vehicle-catalog.js';
import { buildPostgrestIlikeOrFilter, mapListingClientToRow } from '../supabase-client.js';
import { filterParts, buildZeroResultFallback } from '../src/features/listings/parts-search.js';

test('Egyptian market vehicle catalog loads all 61 brands and 573 models cleanly', () => {
  const makes = getAllMakes();
  const allModels = getAllModelsWithMake();
  assert.equal(makes.length, 61);
  assert.equal(allModels.length, 573);

  const seenMakeSlugs = new Set();
  for (const make of makes) {
    assert.ok(make.slug && make.en && make.ar, `Make missing required fields: ${JSON.stringify(make)}`);
    assert.equal(seenMakeSlugs.has(make.slug), false, `Duplicate make slug: ${make.slug}`);
    seenMakeSlugs.add(make.slug);
    assert.ok(make.models.length > 0, `Make ${make.slug} must have at least one model`);
  }

  const popular = getPopularMakes();
  assert.equal(popular.length, 12);
  assert.deepEqual(popular.map(m => m.slug), POPULAR_MAKE_SLUGS);
  assert.equal(popular.length + getOtherMakes().length, 61);
});

test('dynamic vehicle years span from 2027 down to 1980', () => {
  assert.equal(VEHICLE_YEAR_MAX, 2027);
  assert.equal(VEHICLE_YEAR_MIN, 1980);
  const years = getVehicleYears();
  assert.equal(years[0], '2027');
  assert.equal(years[years.length - 1], '1980');
  assert.equal(years.length, 48);
});

test('Arabic normalization handles hamza, taa marbuta, alif maqsura, diacritics, and tatweel', () => {
  assert.equal(normalizeVehicleSearchText('أوبل'), normalizeVehicleSearchText('اوبل'));
  assert.equal(normalizeVehicleSearchText('إلنترا'), normalizeVehicleSearchText('النترا'));
  assert.equal(normalizeVehicleSearchText('تُويُوتَا'), normalizeVehicleSearchText('تويوتا'));
  assert.equal(normalizeVehicleSearchText('هيونداى'), normalizeVehicleSearchText('هيونداي'));
  assert.equal(normalizeVehicleSearchText('سيراتو'), normalizeVehicleSearchText('سـيراتو'));
  assert.equal(normalizeVehicleSearchText('ماركة'), normalizeVehicleSearchText('ماركه'));

  const range = findNormalizedMatchRange('إلنترا CN7', 'النترا');
  assert.ok(range, 'should find match range across hamza variants');
  assert.equal('إلنترا CN7'.slice(range.start, range.end), 'إلنترا');
});

test('bilingual fuzzy search matches makes and models across English, Arabic, and slugs', () => {
  const hyundaiEn = searchMakes('hyun');
  assert.equal(hyundaiEn.isFiltered, true);
  assert.equal(hyundaiEn.results[0]?.slug, 'hyundai');

  const hyundaiAr = searchMakes('هيونداى');
  assert.equal(hyundaiAr.results[0]?.slug, 'hyundai');

  const mercedesSlug = searchMakes('mercedes_benz');
  assert.equal(mercedesSlug.results[0]?.slug, 'mercedes_benz');

  const corollaFiltered = searchModels('corolla', 'toyota');
  assert.equal(corollaFiltered.isCrossBrand, false);
  assert.ok(corollaFiltered.results.length >= 4);
  assert.ok(corollaFiltered.results.every(item => item.make.slug === 'toyota'));

  // Model-First cross-brand search when Make is empty
  const sunnyCrossBrand = searchModels('صنى', '');
  assert.equal(sunnyCrossBrand.isCrossBrand, true);
  assert.ok(sunnyCrossBrand.results.length >= 2);
  assert.equal(sunnyCrossBrand.results[0].make.slug, 'nissan');
  assert.ok(sunnyCrossBrand.results.some(item => item.model.slug === 'sunny_n17'));

  const ceratoCrossBrand = searchModels('cerato', '');
  assert.ok(ceratoCrossBrand.results.length >= 2);
  assert.equal(ceratoCrossBrand.results[0].make.slug, 'kia');
});

test('display localization renders Arabic or English labels and never raw lowercase slugs', () => {
  assert.equal(getMakeLabel('kia', 'ar'), 'كيا');
  assert.equal(getMakeLabel('kia', 'en'), 'Kia');
  assert.equal(getMakeLabel('mercedes-benz', 'ar'), 'مرسيدس');
  assert.equal(getMakeLabel('mercedes_benz', 'en'), 'Mercedes-Benz');

  assert.equal(getModelLabel('toyota', 'corolla_e170', 'ar'), 'كورولا (2014-2019)');
  assert.equal(getModelLabel('toyota', 'corolla_e170', 'en'), 'Corolla (2014-2019)');
  assert.equal(getModelLabel('kia', 'cerato', 'ar'), 'سيراتو');
  assert.equal(getModelLabel('kia', 'cerato', 'en'), 'Cerato');

  assert.equal(formatVehicleDisplay({ make: 'kia', model: 'cerato', year: '2016' }, 'ar'), 'كيا سيراتو 2016');
  assert.equal(formatVehicleDisplay({ make: 'kia', model: 'cerato', year: '2016' }, 'en'), 'Kia Cerato 2016');
  assert.equal(formatVehicleDisplay({ make: 'kia', model: 'cerato', year: '2016', lang: 'en' }), 'Kia Cerato 2016');
});

test('backward compatibility matches legacy Supabase slugs, Arabic names, English names, and generation variants', () => {
  // Legacy make slug mercedes-benz <-> canonical mercedes_benz
  assert.equal(resolveCanonicalMake('mercedes-benz')?.slug, 'mercedes_benz');
  assert.equal(matchesVehicleMake('mercedes-benz', 'mercedes_benz'), true);
  assert.equal(matchesVehicleMake('مرسيدس', 'mercedes_benz'), true);
  assert.equal(matchesVehicleMake('Mercedes-Benz', 'mercedes_benz'), true);

  // Legacy generic model "corolla" matches generation "corolla_e170" and vice versa
  assert.equal(matchesVehicleModel('toyota', 'corolla', 'toyota', 'corolla_e170'), true);
  assert.equal(matchesVehicleModel('toyota', 'Corolla', 'toyota', 'corolla_e170'), true);
  assert.equal(matchesVehicleModel('toyota', 'كورولا', 'toyota', 'corolla_e170'), true);
  assert.equal(matchesVehicleModel('toyota', 'corolla_e170', 'toyota', 'corolla'), true);
  assert.equal(matchesVehicleModel('toyota', 'yaris', 'toyota', 'corolla_e170'), false);

  // Year-aware canonical inference on CSV/import normalization
  const resolved = resolveCanonicalVehicle('تويوتا', 'كورولا', { year: '2017', inferGenerationFromYear: true });
  assert.equal(resolved.makeSlug, 'toyota');
  assert.equal(resolved.modelSlug, 'corolla_e170');

  // PostgREST query variants include slug, English, Arabic, and legacy family
  const makeVariants = getMakeQueryVariants('mercedes_benz');
  assert.ok(makeVariants.includes('mercedes_benz'));
  assert.ok(makeVariants.includes('mercedes-benz'));
  assert.ok(makeVariants.includes('مرسيدس'));

  const modelVariants = getModelQueryVariants('toyota', 'corolla_e170');
  assert.ok(modelVariants.includes('corolla_e170'));
  assert.ok(modelVariants.includes('corolla'));
  assert.ok(modelVariants.includes('كورولا'));

  const orClause = buildPostgrestIlikeOrFilter('make', makeVariants);
  assert.ok(orClause.includes('make.ilike."mercedes_benz"'));
  assert.ok(orClause.includes('make.ilike."mercedes-benz"'));

  // filterParts matches legacy stored listing when searching by canonical generation slug
  const legacyListings = [
    { id: '1', partName: 'مقص أمامي', make: 'toyota', model: 'corolla', year: '2017', status: 'approved', isAvailable: true },
    { id: '2', partName: 'فانوس أمامي', make: 'kia', model: 'cerato', year: '2015', status: 'approved', isAvailable: true }
  ];
  const matched = filterParts(legacyListings, { make: 'toyota', model: 'corolla_e170' });
  assert.equal(matched.length, 1);
  assert.equal(matched[0].id, '1');

  // Zero-result fallback includes prefill params for custom request form
  const fallback = buildZeroResultFallback([], { make: 'kia', model: 'cerato_k3', year: '2016', part: 'ردياتير' });
  assert.equal(fallback.customRequestPrefill.make, 'kia');
  assert.equal(fallback.customRequestPrefill.model, 'cerato_k3');
  assert.equal(fallback.customRequestPrefill.year, '2016');
  assert.equal(fallback.customRequestPrefill.part, 'ردياتير');
});

test('all buyer and seller pages wire the searchable combobox and localized vehicle display', async () => {
  const [homeHtml, listingHtml, productHtml, creationHtml, importHtml, dashboardHtml, buyerHtml] = await Promise.all([
    readFile(new URL('../home_page/code.html', import.meta.url), 'utf8'),
    Promise.all([readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n')),
    Promise.all([readFile(new URL('../product_info_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/product-info.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n')),
    `${await readFile(new URL('../seller_product_creation/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-creation.page.js', import.meta.url), 'utf8')}`,
    `${await readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8')}`,
    `${await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/dashboard/inventory-table.js', import.meta.url), 'utf8')}`,
    readFile(new URL('../buyer_account/code.html', import.meta.url), 'utf8')
  ]);

  assert.match(homeHtml, /\/src\/features\/listings\/parts-search-ui\.js['\"]/);
  assert.match(listingHtml, /\/src\/features\/listings\/parts-search-ui\.js['\"]/);
  assert.ok(listingHtml.includes('/src/features/listings/vehicle-catalog.js'));
  assert.ok(listingHtml.includes('#custom-request-section'));
  assert.ok(productHtml.includes('/src/features/listings/vehicle-catalog.js'));
  assert.ok(creationHtml.includes('createVehicleComboboxPair'));
  assert.ok(!creationHtml.includes('const vehicleCatalog = {'), 'hardcoded 21-brand catalog removed from seller_product_creation');
  assert.ok(importHtml.includes('createVehicleComboboxPair'));
  assert.ok(!importHtml.includes('const vehicleCatalog = {'), 'hardcoded 21-brand catalog removed from seller_product_import');
  assert.ok(dashboardHtml.includes('mountVehicleCombobox'));
  assert.ok(dashboardHtml.includes('matchesVehicleMake'));
  assert.ok(buyerHtml.includes('formatVehicleDisplay'));
});

test('optional product name auto-generates from vehicle and part details on creation form and row mapper', async () => {
  assert.equal(
    buildDefaultPartName({
      make: 'hyundai',
      model: 'elantra_hd',
      year: '2023-2024',
      subcategory: 'تيل فرامل خلفي',
      category: 'الفرامل'
    }),
    'تيل فرامل خلفي هيونداي إلنترا HD 2023-2024'
  );

  assert.equal(
    buildDefaultPartName({
      make: 'hyundai',
      model: 'elantra_hd',
      year: '2023-2024',
      category: 'الفرامل'
    }),
    'الفرامل هيونداي إلنترا HD 2023-2024'
  );

  assert.equal(
    resolvePartName('   ', {
      make: 'hyundai',
      model: 'elantra_hd',
      year: '2023-2024',
      subcategory: 'تيل فرامل خلفي'
    }),
    'تيل فرامل خلفي هيونداي إلنترا HD 2023-2024'
  );

  assert.equal(
    resolvePartName('تيل فرامل خلفي أصلي كوري', {
      make: 'hyundai',
      model: 'elantra_hd',
      year: '2023-2024',
      subcategory: 'تيل فرامل خلفي'
    }),
    'تيل فرامل خلفي أصلي كوري'
  );

  const autoRow = mapListingClientToRow({
    partName: '',
    make: 'hyundai',
    model: 'elantra_hd',
    year: '2023-2024',
    category: 'الفرامل',
    subcategory: 'تيل فرامل خلفي',
    price: 850
  }, 'seller-1');
  assert.equal(autoRow.part_name, 'تيل فرامل خلفي هيونداي إلنترا HD 2023-2024');

  const customRow = mapListingClientToRow({
    partName: 'تيل فرامل أصلي بالعلبة',
    make: 'hyundai',
    model: 'elantra_hd',
    year: '2023-2024',
    category: 'الفرامل',
    subcategory: 'تيل فرامل خلفي',
    price: 850
  }, 'seller-1');
  assert.equal(customRow.part_name, 'تيل فرامل أصلي بالعلبة');

  const creationHtml = `${await readFile(new URL('../seller_product_creation/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-creation.page.js', import.meta.url), 'utf8')}`;
  const partNameInputMatch = creationHtml.match(/<input[^>]*id="create-part-name"[^>]*>/);
  assert.ok(partNameInputMatch, 'create-part-name input exists');
  assert.ok(!/\brequired\b/.test(partNameInputMatch[0]), 'create-part-name input must not be required');
  assert.ok(creationHtml.includes('id="create-part-name-preview"'));
  assert.ok(creationHtml.includes('updatePartNamePreview'));
  assert.ok(creationHtml.includes('resolvePartName('));
});

