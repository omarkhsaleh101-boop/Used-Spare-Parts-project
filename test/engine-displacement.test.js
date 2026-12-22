import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ENGINE_CC_OPTIONS,
  VALID_ENGINE_CC_CODES,
  extractEngineCCFromQuery,
  formatEngineCCLabel,
  getEngineCCMatchRank,
  getEngineCCOptionsForModel,
  isEngineCCDefaultAllCategory,
  isEngineCCRecommendedCategory,
  matchesEngineCCFilter,
  normalizeEngineCC
} from '../src/data/engineDisplacements.js';
import { getAllMakes, getModelsForMake } from '../src/features/listings/vehicle-catalog.js';
import { detectEngineCCSensitivePart, filterParts } from '../src/features/listings/parts-search.js';
import { computeVisualFinderAvailability } from '../src/features/visual-finder/visual-diagrams.js';
import {
  buildMarketplaceWhatsAppLeadMessage,
  validateGuestOrderPayload
} from '../src/features/orders/order-leads-shipping.js';
import {
  getEngineCCSensitiveParts,
  getPartRecord,
  isListingEngineCCSensitive,
  isPartEngineCCSensitive
} from '../src/shared/lib/product-categories.js';
import { parseImportRows, validateImportRow } from '../src/features/seller/csv-import.js';
import { buildSellerImportTemplateWorkbook, parseImportWorkbookBuffer } from '../src/features/seller/server/import-workbook.js';
import {
  postProcessInventoryScanResult,
  postProcessSalesOrderScanResult
} from '../src/features/seller/handwritten-sheet-scanner.js';
import { buildPrintableChecklistDocument } from '../src/features/seller/seller-onboarding-checklist.js';
import { parseAdminBulkCsv, validateAdminListingDraft } from '../src/features/admin/admin-helpers.js';
import {
  ALL_NESTED_SEARCH_STEPS,
  buildNestedSearchUrl,
  formatNestedSearchSummary,
  getNestedOptionsForStep,
  isNestedSearchComplete,
  requiresConditionalEngineCCStep
} from '../src/features/listings/nested-vehicle-search.js';

test('100% of models in egypt-vehicles.json resolve to valid canonical Egyptian CC codes', () => {
  const makes = getAllMakes();
  assert.ok(makes.length >= 61);

  let totalModels = 0;
  for (const make of makes) {
    const models = getModelsForMake(make.slug);
    for (const model of models) {
      totalModels += 1;
      const options = getEngineCCOptionsForModel(make.slug, model.slug, { includeAllOption: false });
      assert.ok(
        Array.isArray(options) && options.length >= 1,
        `Expected at least 1 CC option for ${make.slug}/${model.slug}`
      );
      for (const opt of options) {
        assert.ok(
          VALID_ENGINE_CC_CODES.has(opt.code) && opt.code !== 'all',
          `Invalid CC code "${opt.code}" for ${make.slug}/${model.slug}`
        );
      }
    }
  }
  assert.ok(totalModels >= 573, `Expected at least 573 models checked, got ${totalModels}`);
});

test('key Egyptian market vehicles map to their exact real-world engine CCs', () => {
  const codes = (make, model) => getEngineCCOptionsForModel(make, model, { includeAllOption: false }).map(o => o.code);

  assert.deepEqual(codes('toyota', 'corolla'), ['1300', '1600', '1800', 'hybrid']);
  assert.deepEqual(codes('toyota', 'corolla_cross'), ['1800', 'hybrid']);
  assert.deepEqual(codes('nissan', 'sunny_n16'), ['1600']);
  assert.deepEqual(codes('nissan', 'sunny_n17'), ['1500']);
  assert.deepEqual(codes('hyundai', 'tucson'), ['1600', '1600T']);
  assert.deepEqual(codes('fiat', 'tipo'), ['1400', '1600']);
  assert.deepEqual(codes('skoda', 'octavia'), ['1400T', '1600', '2000T']);
  assert.deepEqual(codes('volkswagen', 'tiguan'), ['1400T', '2000T']);
  assert.deepEqual(codes('mg', 'mg_5'), ['1500']);
  assert.deepEqual(codes('byd', 'f3'), ['1500']);
  assert.deepEqual(codes('chery', 'arrizo_5'), ['1500']);
  assert.deepEqual(codes('tesla', 'model_3'), ['ev']);
});

test('normalizeEngineCC handles Arabic numerals, liter decimals, turbo shorthand, hybrid, EV, and all', () => {
  assert.equal(normalizeEngineCC('١٦٠٠'), '1600');
  assert.equal(normalizeEngineCC('1.6'), '1600');
  assert.equal(normalizeEngineCC('1.6L'), '1600');
  assert.equal(normalizeEngineCC('1.6 لتر'), '1600');
  assert.equal(normalizeEngineCC('1.5T'), '1500T');
  assert.equal(normalizeEngineCC('1.5 تيربو'), '1500T');
  assert.equal(normalizeEngineCC('١.٥ تيربو'), '1500T');
  assert.equal(normalizeEngineCC('1.4 TSI'), '1400T');
  assert.equal(normalizeEngineCC('2.7L'), '2700');
  assert.equal(normalizeEngineCC('3.5L'), '3000+');
  assert.equal(normalizeEngineCC('الكل'), 'all');
  assert.equal(normalizeEngineCC('جميع المحركات'), 'all');
  assert.equal(normalizeEngineCC('All Engines'), 'all');
  assert.equal(normalizeEngineCC('هايبرد'), 'hybrid');
  assert.equal(normalizeEngineCC('كهرباء'), 'ev');
  assert.equal(normalizeEngineCC('Electric'), 'ev');
  assert.equal(normalizeEngineCC(''), null);
  assert.equal(normalizeEngineCC(null), null);
  assert.equal(normalizeEngineCC('not-a-cc'), null);
});

test('extractEngineCCFromQuery extracts CC intent without colliding with 4-digit model years', () => {
  assert.equal(extractEngineCCFromQuery('موتور لانسر 1600').engineCC, '1600');
  assert.equal(extractEngineCCFromQuery('رادياتير 1.5 تيربو').engineCC, '1500T');
  assert.equal(extractEngineCCFromQuery('فتيس ١٣٠٠').engineCC, '1300');
  assert.equal(extractEngineCCFromQuery('تويوتا كورولا 2016 فانوس أمامي').engineCC, null);
  assert.equal(extractEngineCCFromQuery('هوندا سيفيك 2020 اكصدام').engineCC, null);
  assert.equal(extractEngineCCFromQuery('نيسان صني 2019 1500').engineCC, '1500');
});

test('Smart Fitment Filter includes exact CC + all + null, excludes conflicting CC, and ranks exact first', () => {
  assert.equal(matchesEngineCCFilter('1600', '1600'), true);
  assert.equal(matchesEngineCCFilter('all', '1600'), true);
  assert.equal(matchesEngineCCFilter(null, '1600'), true);
  assert.equal(matchesEngineCCFilter('', '1600'), true);
  assert.equal(matchesEngineCCFilter('1300', '1600'), false);
  assert.equal(matchesEngineCCFilter('1600T', '1600'), false);
  assert.equal(matchesEngineCCFilter('2000', '1600'), false);
  assert.equal(matchesEngineCCFilter('1600', ''), true);
  assert.equal(matchesEngineCCFilter('1300', 'all'), true);

  assert.ok(getEngineCCMatchRank('1600', '1600') < getEngineCCMatchRank('all', '1600'));
  assert.ok(getEngineCCMatchRank('1600', '1600') < getEngineCCMatchRank(null, '1600'));

  const listings = [
    { id: 'legacy-null', partName: 'رادياتير كورولا', make: 'toyota', model: 'corolla', year: '2016', category: 'cooling_system', engineCC: null, price: 2500 },
    { id: 'universal-all', partName: 'رادياتير كورولا عام', make: 'toyota', model: 'corolla', year: '2016', category: 'cooling_system', engineCC: 'all', price: 2400 },
    { id: 'exact-1600', partName: 'رادياتير كورولا 1600', make: 'toyota', model: 'corolla', year: '2016', category: 'cooling_system', engineCC: '1600', price: 2600 },
    { id: 'wrong-1300', partName: 'رادياتير كورولا 1300', make: 'toyota', model: 'corolla', year: '2016', category: 'cooling_system', engineCC: '1300', price: 2200 },
    { id: 'wrong-turbo', partName: 'رادياتير كورولا تيربو', make: 'toyota', model: 'corolla', year: '2016', category: 'cooling_system', engineCC: '1600T', price: 3200 }
  ];

  const filtered1600 = filterParts(listings, { make: 'toyota', model: 'corolla', engineCC: '1600' });
  assert.deepEqual(
    filtered1600.map(l => l.id),
    ['exact-1600', 'legacy-null', 'universal-all']
  );

  // Empty or 'all' returns all 5 listings
  const filteredAll = filterParts(listings, { make: 'toyota', model: 'corolla', engineCC: 'all' });
  assert.equal(filteredAll.length, 5);

  // Free-text query auto-intent extracts 1600
  const queried = filterParts(listings, { queryText: 'رادياتير كورولا 1600' });
  assert.equal(queried[0].id, 'exact-1600');
  assert.equal(queried.some(l => l.id === 'wrong-1300'), false);
});

test('Visual Car Explorer availability respects Smart Fitment engineCC filter', () => {
  const listings = [
    { id: '1', partName: 'موتور كامل', make: 'toyota', model: 'corolla', year: '2018', category: 'engine_transmission_drivetrain', subcategory: 'complete_engine', engineCC: '1600', status: 'approved', isAvailable: true },
    { id: '2', partName: 'موتور كامل 1300', make: 'toyota', model: 'corolla', year: '2018', category: 'engine_transmission_drivetrain', subcategory: 'complete_engine', engineCC: '1300', status: 'approved', isAvailable: true },
    { id: '3', partName: 'فانوس أمامي', make: 'toyota', model: 'corolla', year: '2018', category: 'lights_mirrors', subcategory: 'headlight', engineCC: 'all', status: 'approved', isAvailable: true }
  ];

  const availability = computeVisualFinderAvailability(listings, {
    make: 'toyota',
    model: 'corolla',
    year: '2018',
    engineCC: '1600'
  });

  assert.equal(availability.totalMatchingListings, 2);
  assert.equal(availability.categoryCounts.engine_transmission_drivetrain, 1);
  assert.equal(availability.categoryCounts.lights_mirrors, 1);
});

test('Smart category helpers distinguish body/lights vs mechanical categories', () => {
  assert.equal(isEngineCCDefaultAllCategory('body_exterior'), true);
  assert.equal(isEngineCCDefaultAllCategory('lights_mirrors'), true);
  assert.equal(isEngineCCDefaultAllCategory('interior_cabin'), true);
  assert.equal(isEngineCCRecommendedCategory('engine_transmission_drivetrain'), true);
  assert.equal(isEngineCCRecommendedCategory('cooling_system'), true);
  assert.equal(isEngineCCRecommendedCategory('body_exterior'), false);
});

test('WhatsApp lead message includes engineCC only when specific (omits for all/null)', () => {
  const msgWithCC = buildMarketplaceWhatsAppLeadMessage({
    partName: 'موتور كامل',
    make: 'toyota',
    model: 'corolla',
    year: '2019',
    engineCC: '1600',
    price: 45000
  });
  assert.ok(msgWithCC.includes('1600 CC'));

  const msgAll = buildMarketplaceWhatsAppLeadMessage({
    partName: 'فانوس أمامي',
    make: 'toyota',
    model: 'corolla',
    year: '2019',
    engineCC: 'all',
    price: 3500
  });
  assert.ok(!msgAll.includes('سعة المحرك'));
});

test('CSV/XLSX bulk import and admin CSV normalize and validate engineCC', async () => {
  const csv = [
    'partName,make,model,year,engineCC,price,quantity',
    'رادياتير,toyota,corolla,2018,1.6L,3200,2',
    'فانوس أمامي,hyundai,tucson,2021,1.6 تيربو,6500,1',
    'اكصدام,nissan,sunny_n17,2020,,2500,1'
  ].join('\n');

  const rows = parseImportRows(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].engineCC, '1600');
  assert.equal(rows[1].engineCC, '1600T');
  assert.equal(rows[2].engineCC, '');
  assert.equal(validateImportRow(rows[0]).isValid, true);
  assert.equal(validateImportRow(rows[1]).isValid, true);
  assert.equal(validateImportRow(rows[2]).isValid, true);

  const invalidRow = validateImportRow({
    partName: 'موتور',
    make: 'toyota',
    model: 'corolla',
    year: '2018',
    engineCC: '99999XYZ',
    price: '10000'
  });
  assert.equal(invalidRow.isValid, false);

  // Round-trip ExcelJS workbook template with engineCC dropdown & sample rows
  const buf = await buildSellerImportTemplateWorkbook();
  const parsedXlsx = await parseImportWorkbookBuffer(buf);
  assert.ok(parsedXlsx.length >= 2);
  assert.equal(parsedXlsx[0].engineCC, '1600');

  // Admin bulk CSV + draft validator
  const adminParsed = parseAdminBulkCsv(
    'part_name,make,model,year,engine_cc,price,quantity\nموتور,toyota,corolla,2019,1.6,45000,1'
  );
  assert.equal(adminParsed.validItems.length, 1);
  assert.equal(adminParsed.validItems[0].draft.engineCC, '1600');

  const adminDraft = validateAdminListingDraft({
    partName: 'موتور',
    make: 'toyota',
    model: 'corolla',
    year: '2019',
    engineCC: '1.5 تيربو',
    price: 45000,
    quantity: 1
  });
  assert.equal(adminDraft.ok, true);
  assert.equal(adminDraft.listing.engine_cc, '1500T');
});

test('Handwritten Vision scanner post-processing extracts and normalizes engine_cc', () => {
  const inv = postProcessInventoryScanResult({
    sheet_meta: { vehicle_info: 'تويوتا كورولا 2018 1.6', engine_cc: '1.6L' },
    items: [
      { raw_text: 'موتور ١٦٠٠', part_name_ar: 'موتور كامل', unit_price: 42000, quantity: 1 },
      { raw_text: 'تيربو 1.5T', part_name_ar: 'شاحن تيربو', engine_cc: '1.5 تيربو', unit_price: 15000, quantity: 1 }
    ]
  });
  assert.equal(inv.sheet_meta.engine_cc, '1600');
  assert.equal(inv.items[0].engine_cc, '1600');
  assert.equal(inv.items[1].engine_cc, '1500T');

  const order = postProcessSalesOrderScanResult({
    order_meta: { vehicle_info: 'لانسر شارك ١٦٠٠', engine_cc: null },
    items: [
      { raw_text: 'كمبروسر تكييف', part_name_ar: 'كمبروسر تكييف', quantity: 1, unit_price: 6500, line_total: 6500 }
    ]
  });
  assert.equal(order.order_meta.engine_cc, '1600');
  assert.equal(order.items[0].engine_cc, '1600');
});

test('Printable Seller Onboarding Checklist renders vehicleEngineCC while preserving 2-page A4 layout', () => {
  const doc = buildPrintableChecklistDocument({
    vehicleMake: 'تويوتا',
    vehicleModel: 'كورولا',
    vehicleYear: '2019-2023',
    vehicleEngineCC: '1600 CC'
  });
  assert.ok(doc.html.includes('سعة المحرك (CC):'));
  assert.ok(doc.html.includes('1600 CC'));
  assert.ok(doc.stats.totalPages <= 2, `Expected <= 2 pages, got ${doc.stats.totalPages}`);
  assert.equal(formatEngineCCLabel('1600T', 'ar'), '1600 CC تيربو');
  assert.equal(formatEngineCCLabel('1600T', 'en'), '1600 CC Turbo');
  assert.ok(ENGINE_CC_OPTIONS.length >= 24);
});

test('Unified nested vehicle search integrates engine_cc step inside single cascading dropdown', () => {
  assert.deepEqual(ALL_NESTED_SEARCH_STEPS, ['make', 'model', 'year', 'engine_cc', 'category', 'part']);

  const ccStep = getNestedOptionsForStep(
    'engine_cc',
    { make: 'toyota', model: 'corolla', year: '2020' },
    '',
    'ar'
  );
  const values = ccStep.groups.flatMap((g) => g.items.map((i) => i.value));
  assert.equal(values[0], 'all');
  assert.ok(values.includes('1600'));
  assert.ok(values.includes('1800'));
  assert.ok(values.includes('hybrid'));
  assert.equal(ccStep.canExpandEngineCCs, true);

  const summary = formatNestedSearchSummary(
    { make: 'toyota', model: 'corolla', year: '2020', engine_cc: '1600', category: 'engine', part: 'engine_complete' },
    'ar'
  );
  assert.ok(summary.some((s) => s.step === 'engine_cc' && s.label.includes('1600')));

  const url = buildNestedSearchUrl({
    make: 'toyota',
    model: 'corolla',
    year: '2020',
    engine_cc: '1600',
    category: 'engine',
    part: 'engine_complete'
  });
  assert.ok(url.includes('engine_cc=1600'));

  const urlAll = buildNestedSearchUrl({
    make: 'toyota',
    model: 'corolla',
    year: '2020',
    engine_cc: 'all',
    category: 'engine',
    part: 'engine_complete'
  });
  assert.equal(urlAll.includes('engine_cc='), false);
});

test('Main search omits engine CC card while listing page keeps optional engine CC filter at the bottom after category and part type', async () => {
  const { readFile } = await import('node:fs/promises');
  const [searchUiJs, homeHtml, listingHtml] = await Promise.all([
    readFile(new URL('../src/features/listings/parts-search-ui.js', import.meta.url), 'utf8'),
    readFile(new URL('../home_page/code.html', import.meta.url), 'utf8'),
    Promise.all([readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n'))
  ]);

  assert.match(
    searchUiJs,
    /steps:\s*\[\s*'make'\s*,\s*'model'\s*,\s*'year'\s*,\s*'category'\s*,\s*'part'\s*\]/,
    'Main nested search should omit engine_cc step'
  );

  const homeFormMatch = homeHtml.match(/<form id="home-parts-search"[\s\S]*?<\/form>/);
  assert.ok(homeFormMatch, 'home_page should contain #home-parts-search');
  assert.equal(
    homeFormMatch[0].includes('name="engine_cc"'),
    false,
    'Main home search form should not include engine_cc field'
  );

  const listingFormMatch = listingHtml.match(/<form data-parts-search[\s\S]*?<\/form>/);
  assert.ok(listingFormMatch, 'listing_page should contain sidebar filter form');
  const listingForm = listingFormMatch[0];
  const categoryIdx = listingForm.indexOf('name="category"');
  const partIdx = listingForm.indexOf('name="part"');
  const positionIdx = listingForm.indexOf('name="position"');
  const engineCCIdx = listingForm.indexOf('name="engine_cc"');

  assert.ok(categoryIdx > 0 && partIdx > categoryIdx, 'Part type should follow part category');
  assert.ok(engineCCIdx > partIdx, 'Engine CC filter must be positioned after part category and part type');
  assert.ok(engineCCIdx > positionIdx, 'Engine CC filter must be at the bottom of the listing filter list');
  assert.ok(listingForm.includes('جميع المحركات (اختياري)'), 'Engine CC filter must remain optional on listing_page');
});

test('Part-level Engine CC sensitivity covers powertrain/cooling/fuel/ECU parts only and renames MAF to الإيرماس / Mass Air Flow', () => {
  const maf = getPartRecord('mass_air_flow_sensor');
  assert.ok(maf, 'mass_air_flow_sensor must exist in catalog');
  assert.equal(maf.name_ar, 'الإيرماس');
  assert.equal(maf.name_en, 'Mass Air Flow');
  assert.equal(maf.requires_engine_cc, true);
  assert.equal(getPartRecord('حساس الإيرماس')?.id, 'mass_air_flow_sensor', 'Legacy alias حساس الإيرماس should still resolve');

  // Sensitive parts
  const sensitiveExamples = [
    ['موتور كامل', 'محرك وفتيس ونقل حركة'],
    ['كنترول موتور / كمبيوتر', 'كهرباء وكنترولات'],
    ['بوابة منافولد', 'محرك وفتيس ونقل حركة'],
    ['بوابة إلكترونية', 'كهرباء وكنترولات'],
    ['الإيرماس', 'كهرباء وكنترولات'],
    ['رادياتير', 'دورة مياه وتبريد'],
    ['شاحن تيربو', 'محرك وفتيس ونقل حركة'],
    ['رشاشات وقود', 'دورة وقود وفلاتر'],
    ['كمبروسر تكييف', 'تكييف'],
    ['فتيس أوتوماتيك', 'محرك وفتيس ونقل حركة'],
    ['دينامو', 'كهرباء وكنترولات'],
    ['مارش', 'كهرباء وكنترولات'],
    ['طلمبة باور', 'عفشة ودركسيون'],
    ['كوبلن / عمود إدارة', 'عفشة ودركسيون']
  ];
  for (const [partName, catName] of sensitiveExamples) {
    assert.equal(
      isPartEngineCCSensitive(partName, catName),
      true,
      `Expected "${partName}" (${catName}) to be Engine-CC-sensitive`
    );
  }

  // Non-sensitive parts (including tricky false-positive names like wiper motor / mirror / body / brakes)
  const nonSensitiveExamples = [
    ['إكصدام', 'صاج وأجزاء خارجية'],
    ['فانوس أمامي', 'فوانيس ومرايات'],
    ['مراية جانبية', 'فوانيس ومرايات'],
    ['تيل فرامل', 'فرامل'],
    ['موتور مساحات', 'كهرباء وكنترولات'],
    ['موتور زجاج', 'كهرباء وكنترولات'],
    ['علبة فيوزات كاملة', 'كهرباء وكنترولات'],
    ['قربة مساحات', 'دورة مياه وتبريد'],
    ['مساعد كامل (بالسوستة والبطاحة)', 'عفشة ودركسيون'],
    ['طارة دركسيون', 'صالون وداخلية']
  ];
  for (const [partName, catName] of nonSensitiveExamples) {
    assert.equal(
      isPartEngineCCSensitive(partName, catName),
      false,
      `Expected "${partName}" (${catName}) NOT to be Engine-CC-sensitive`
    );
  }

  // Listing-level check handles wiper motor without false positive from "موتور"
  assert.equal(
    isListingEngineCCSensitive({ partName: 'موتور مساحات تويوتا كورولا', category: 'كهرباء وكنترولات' }),
    false
  );
  assert.equal(
    isListingEngineCCSensitive({ partName: 'موتور كامل تويوتا كورولا', category: 'محرك وفتيس ونقل حركة' }),
    true
  );
  assert.equal(
    isListingEngineCCSensitive({ partName: 'بوابة منافولد لانسر', category: 'محرك وفتيس ونقل حركة' }),
    true
  );
  assert.equal(
    isListingEngineCCSensitive({ partName: 'إكصدام أمامي لانسر', category: 'صاج وأجزاء خارجية' }),
    false
  );

  const allSensitive = getEngineCCSensitiveParts({ includeConsumables: true });
  assert.ok(allSensitive.length >= 50, `Expected at least 50 CC-sensitive parts, got ${allSensitive.length}`);
});

test('filterParts applies Engine CC ONLY to CC-sensitive parts and ignores CC on body/lights/interior/brakes', () => {
  const listings = [
    { id: 'eng-1600', partName: 'موتور كامل', make: 'toyota', model: 'corolla', year: '2018', category: 'محرك وفتيس ونقل حركة', subcategory: 'موتور كامل', engineCC: '1600', price: 45000 },
    { id: 'eng-1300', partName: 'موتور كامل', make: 'toyota', model: 'corolla', year: '2018', category: 'محرك وفتيس ونقل حركة', subcategory: 'موتور كامل', engineCC: '1300', price: 38000 },
    { id: 'bumper-1300', partName: 'إكصدام أمامي', make: 'toyota', model: 'corolla', year: '2018', category: 'صاج وأجزاء خارجية', subcategory: 'إكصدام', engineCC: '1300', price: 3200 },
    { id: 'light-2000', partName: 'فانوس أمامي', make: 'toyota', model: 'corolla', year: '2018', category: 'فوانيس ومرايات', subcategory: 'فانوس أمامي', engineCC: '2000', price: 2800 }
  ];

  // Filtering by CC=1600 excludes 1300 engine, but keeps bumper & headlight because they are NOT CC-sensitive
  const filtered1600 = filterParts(listings, { make: 'toyota', model: 'corolla', engineCC: '1600' });
  assert.equal(filtered1600.some(i => i.id === 'eng-1600'), true);
  assert.equal(filtered1600.some(i => i.id === 'eng-1300'), false);
  assert.equal(filtered1600.some(i => i.id === 'bumper-1300'), true);
  assert.equal(filtered1600.some(i => i.id === 'light-2000'), true);

  // Explicitly filtering bumper with engineCC=1600 still returns bumper tagged 1300
  const filteredBumper = filterParts(listings, {
    make: 'toyota',
    model: 'corolla',
    category: 'صاج وأجزاء خارجية',
    part: 'إكصدام',
    engineCC: '1600'
  });
  assert.deepEqual(filteredBumper.map(i => i.id), ['bumper-1300']);

  // detectEngineCCSensitivePart detects structured & free-text sensitive parts, ignores non-sensitive
  assert.equal(detectEngineCCSensitivePart({ part: 'بوابة منافولد' })?.id, 'throttle_body');
  assert.equal(detectEngineCCSensitivePart({ queryText: 'الإيرماس كورولا' })?.id, 'mass_air_flow_sensor');
  assert.equal(detectEngineCCSensitivePart({ part: 'إكصدام' }), null);
  assert.equal(detectEngineCCSensitivePart({ queryText: 'موتور مساحات كورولا' }), null);
});

test('Nested search requires conditional Engine CC step ONLY for CC-sensitive parts', () => {
  const motorBase = {
    make: 'toyota',
    model: 'corolla',
    year: '2019',
    category: 'محرك وفتيس ونقل حركة',
    part: 'موتور كامل'
  };
  assert.equal(requiresConditionalEngineCCStep(motorBase), true);
  assert.equal(isNestedSearchComplete(motorBase), false, 'Motor search without Engine CC must NOT be complete');
  assert.equal(isNestedSearchComplete({ ...motorBase, engine_cc: 'all' }), false, 'Motor search with "all" CC must NOT be complete');
  assert.equal(isNestedSearchComplete({ ...motorBase, engine_cc: '1600' }), true, 'Motor search with specific CC must be complete');

  const ccRequiredOptions = getNestedOptionsForStep('engine_cc', motorBase, '', 'ar', { requireSpecific: true });
  const requiredValues = ccRequiredOptions.groups.flatMap(g => g.items.map(i => i.value));
  assert.equal(requiredValues.includes('all'), false, 'Required Engine CC step must omit "all" option');
  assert.ok(requiredValues.includes('1600'));

  const bumperBase = {
    make: 'toyota',
    model: 'corolla',
    year: '2019',
    category: 'صاج وأجزاء خارجية',
    part: 'إكصدام'
  };
  assert.equal(requiresConditionalEngineCCStep(bumperBase), false);
  assert.equal(isNestedSearchComplete(bumperBase), true, 'Non-CC-sensitive part must complete without Engine CC');
});

test('Guest order payload validates optional engineCC and product/listing pages wire required CC controls', async () => {
  const validWithCC = validateGuestOrderPayload({
    listingId: '11111111-1111-4111-8111-111111111111',
    buyerName: 'أحمد محمود',
    buyerPhone: '01012345678',
    governorate: 'القاهرة',
    quantity: 1,
    engineCC: '1.6L'
  });
  assert.equal(validWithCC.valid, true);
  assert.equal(validWithCC.value.engineCC, '1600');

  const validWithAllCC = validateGuestOrderPayload({
    listingId: '11111111-1111-4111-8111-111111111111',
    buyerName: 'أحمد محمود',
    buyerPhone: '01012345678',
    governorate: 'القاهرة',
    engineCC: 'all'
  });
  assert.equal(validWithAllCC.valid, true);
  assert.equal(validWithAllCC.value.engineCC, null);

  const invalidCC = validateGuestOrderPayload({
    listingId: '11111111-1111-4111-8111-111111111111',
    buyerName: 'أحمد محمود',
    buyerPhone: '01012345678',
    governorate: 'القاهرة',
    engineCC: 'not-a-cc'
  });
  assert.equal(invalidCC.valid, false);

  const { readFile } = await import('node:fs/promises');
  const [listingHtml, productHtml, serverJs] = await Promise.all([
    Promise.all([readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n')),
    Promise.all([readFile(new URL('../product_info_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/product-info.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n')),
    readFile(new URL('../src/features/orders/server/orders.routes.js', import.meta.url), 'utf8')
  ]);
  assert.ok(listingHtml.includes('id="engine-cc-required-banner"'));
  assert.ok(listingHtml.includes('data-engine-cc-required-badge'));
  assert.ok(productHtml.includes('id="buyer-order-engine-cc-wrap"'));
  assert.ok(productHtml.includes('id="buyer-order-engine-cc"'));
  assert.ok(productHtml.includes('isListingEngineCCSensitive'));
  assert.ok(serverJs.includes('isListingEngineCCSensitive(listing)'));
});



