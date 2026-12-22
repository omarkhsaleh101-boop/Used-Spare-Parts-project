import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseCsv, parseImportRows, validateImportRow, exportListingsToCsv, findMatchingStockListing, findMatchingStockPrice, parseYearField, formatCompactYearField, matchesYear } from '../src/features/seller/csv-import.js';
import { escapeHtml } from '../src/shared/lib/html-utils.js';
import { CATALOG_PARTS } from '../src/shared/lib/product-categories.js';
import { buildQuickImportPresetParts } from '../src/features/seller/quick-import-presets.js';

test('parses quoted commas, escaped quotes, and multiline fields', () => {
  const rows = parseImportRows('\uFEFFpartName,partNumber,make,model,year,price,notes\r\n"قطعة, ""أصلية""",45510-02200,toyota,corolla,2017,100,"line 1\nline 2"\r\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].partName, 'قطعة, "أصلية"');
  assert.equal(rows[0].notes, 'line 1\nline 2');
  assert.equal(validateImportRow(rows[0]).isValid, true);
});

test('rejects malformed or ambiguous CSV files', () => {
  for (const input of [
    'partName,make\n"unterminated,toyota',
    'partName,make\n"part"x,toyota',
    'partName,partName\npart,other',
    'partName,make\npart,toyota,extra',
    'partName,make\n'
  ]) assert.throws(() => parseImportRows(input));
});

test('ignores blank lines and preserves trailing empty fields', () => {
  assert.deepEqual(parseCsv('\nname,price,\r\npart,3,\r\n\n'), [['name', 'price', ''], ['part', '3', '']]);
});

test('requires mandatory fields, allows empty price and warranty, validates numbers', () => {
  const base = { partName: 'part', partNumber: '45510-02200', make: 'toyota', model: 'corolla', year: '2017', price: '10' };
  // Empty price is allowed (buyer contacts the seller); invalid numbers are not.
  assert.equal(validateImportRow({ ...base, price: '' }).isValid, true);
  // OEM part number is optional (serves as product ID if provided)
  assert.equal(validateImportRow({ ...base, partNumber: '' }).isValid, true);
  for (const price of ['0', '-1', '123junk', 'Infinity']) {
    assert.equal(validateImportRow({ ...base, price }).isValid, false, price);
  }
  for (const field of ['partName', 'make', 'model', 'year']) {
    assert.equal(validateImportRow({ ...base, [field]: '' }).isValid, false, field);
  }
  // Empty warranty is allowed (defaults to 14 days); invalid numbers are not.
  assert.equal(validateImportRow({ ...base, warrantyDays: '' }).isValid, true);
  assert.equal(validateImportRow({ ...base, warrantyDays: '30' }).isValid, true);
  for (const warrantyDays of ['0', '-7', '2.5', '14days']) {
    assert.equal(validateImportRow({ ...base, warrantyDays }).isValid, false, warrantyDays);
  }
  for (const quantity of ['0', '-1', '1.5', '12abc', '9007199254740992']) {
    assert.equal(validateImportRow({ ...base, quantity }).isValid, false, quantity);
  }
  assert.equal(validateImportRow({ ...base, quantity: '3' }).isValid, true);
  assert.equal(validateImportRow(base).isValid, true);

  // Category and subcategory validation
  assert.equal(validateImportRow({ ...base, category: 'محرك', subcategory: 'موتور كامل' }).isValid, true);
  assert.equal(validateImportRow({ ...base, category: 'غير معروف' }).isValid, false);
  assert.equal(validateImportRow({ ...base, category: 'محرك', subcategory: 'غير معروف' }).isValid, false);
  assert.equal(validateImportRow({ ...base, category: 'عفشة', subcategory: 'مساعدين أمامي' }).isValid, true);
});

test('validates single year, year ranges, and multiple years', () => {
  const base = { partName: 'part', partNumber: '45510-02200', make: 'toyota', model: 'corolla', year: '2017', price: '10' };

  // Single valid 4-digit years
  assert.equal(validateImportRow({ ...base, year: '2015' }).isValid, true);
  assert.equal(validateImportRow({ ...base, year: '1998' }).isValid, true);

  // Year ranges
  assert.equal(validateImportRow({ ...base, year: '2014-2019' }).isValid, true);
  assert.equal(validateImportRow({ ...base, year: '2014 - 2019' }).isValid, true);
  assert.equal(validateImportRow({ ...base, year: '2010–2015' }).isValid, true);

  // Comma or slash separated years
  assert.equal(validateImportRow({ ...base, year: '2014, 2015, 2016' }).isValid, true);
  assert.equal(validateImportRow({ ...base, year: '2015,2017,2019' }).isValid, true);
  assert.equal(validateImportRow({ ...base, year: '2014/2015' }).isValid, true);

  // Invalid years
  assert.equal(validateImportRow({ ...base, year: '' }).isValid, false);
  assert.equal(validateImportRow({ ...base, year: '15' }).isValid, false);
  assert.equal(validateImportRow({ ...base, year: 'abcd' }).isValid, false);
  assert.equal(validateImportRow({ ...base, year: '2019-2014' }).isValid, false); // start > end
  assert.equal(validateImportRow({ ...base, year: '2014-20' }).isValid, false);
  assert.equal(validateImportRow({ ...base, year: '2014, 15' }).isValid, false);
});

test('repository sample remains importable', async () => {
  const sample = await readFile(new URL('../sample_spare_parts_import.csv', import.meta.url), 'utf8');
  const rows = parseImportRows(sample);
  assert.ok(rows.length > 0);
  assert.equal(rows.filter(row => validateImportRow(row).isValid).length, 4);
  assert.equal(rows.filter(row => !validateImportRow(row).isValid).length, 1);
});

test('escapes text used in HTML and attribute contexts', () => {
  assert.equal(escapeHtml(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
});

test('parses CSV with optional id column and allows overwriting', () => {
  const csvWithId = 'id,partName,partNumber,make,model,year\r\nitem_xyz123,كباس تكييف,,kia,cerato,2015\r\n';
  const rows = parseImportRows(csvWithId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'item_xyz123');
  assert.equal(rows[0].partName, 'كباس تكييف');
  assert.equal(rows[0].partNumber, '');
  assert.equal(validateImportRow(rows[0]).isValid, true);
});

test('exportListingsToCsv exports listing array with backend id and trade price, no part number', () => {
  const listings = [
    {
      id: 'item_123',
      partName: 'كباس تكييف, أصلي',
      partNumber: 'OEM-9988',
      make: 'kia',
      model: 'cerato',
      year: '2015',
      price: 5000,
      warrantyDays: 14,
      quantity: 2
    }
  ];
  const exported = exportListingsToCsv(listings);
  assert.ok(exported.startsWith('id,partName,make,model,year,engineCC,category,subcategory,position,source,price,tradePrice,warrantyDays,quantity,photoUrl'));
  assert.ok(exported.includes('item_123'));
  assert.ok(exported.includes('"كباس تكييف, أصلي"'));
  assert.ok(!exported.includes('OEM-9988'), 'legacy part number is not exported');
  const reimported = parseImportRows(exported);
  assert.equal(reimported.length, 1);
  assert.equal(reimported[0].id, 'item_123');
  assert.equal(reimported[0].partName, 'كباس تكييف, أصلي');
});

test('exportListingsToCsv neutralizes spreadsheet formula injection prefixes', () => {
  const exported = exportListingsToCsv([
    {
      id: 'item_formula',
      partName: '=CMD|\' /C calc\'!A0',
      source: '+12345',
      make: 'kia',
      model: 'cerato',
      year: '2015',
      category: '@SUM(1+1)',
      price: 1000,
      warrantyDays: 14,
      quantity: 1
    }
  ]);
  const rows = parseImportRows(exported);
  assert.equal(rows[0].partName, "'=CMD|' /C calc'!A0");
  assert.equal(rows[0].source, "'+12345");
  assert.equal(rows[0].category, "'@SUM(1+1)");
});

test('findMatchingStockListing and findMatchingStockPrice match identical stock products and extract price (part number ignored)', () => {
  const sellerStock = [
    {
      id: 'stock_1',
      partName: 'موتور كامل',
      partNumber: 'ENG-COR-2016',
      category: 'محرك',
      subcategory: 'موتور كامل',
      make: 'Toyota',
      model: 'Corolla',
      year: '2016',
      price: 45000,
      updatedAt: '2026-11-05T10:00:00Z'
    },
    {
      id: 'stock_2',
      partName: 'فانوس أمامي أصلي',
      partNumber: 'HL-COR-1419',
      category: 'فوانيس وكشافات',
      subcategory: 'فانوس أمامي',
      make: 'toyota',
      model: 'corolla',
      year: '2014-2019',
      price: 7500,
      updatedAt: '2026-11-06T10:00:00Z'
    },
    {
      id: 'stock_3',
      partName: 'إكصدام أمامي',
      partNumber: 'BMP-COR-2016',
      category: 'صاج ودوكو',
      subcategory: 'إكصدام أمامي',
      make: 'toyota',
      model: 'corolla',
      year: '2016',
      price: 0,
      updatedAt: '2026-11-07T10:00:00Z'
    }
  ];

  // Exact match on make, model, year, partName/category/subcategory returns price & partNumber
  const matchEngine = findMatchingStockListing(sellerStock, {
    partName: 'موتور كامل',
    category: 'محرك',
    subcategory: 'موتور كامل',
    make: 'toyota',
    model: 'corolla',
    year: '2016'
  });
  assert.ok(matchEngine);
  assert.equal(matchEngine.price, 45000);
  assert.equal(findMatchingStockPrice(sellerStock, {
    partName: 'موتور كامل',
    category: 'محرك',
    subcategory: 'موتور كامل',
    make: 'toyota',
    model: 'corolla',
    year: '2016'
  }), 45000);

  // Matches subcategory with overlapping year range (2016 within 2014-2019)
  const matchHeadlight = findMatchingStockListing(sellerStock, {
    partName: 'فانوس أمامي',
    category: 'فوانيس وكشافات',
    subcategory: 'فانوس أمامي',
    make: 'toyota',
    model: 'corolla',
    year: '2016'
  });
  assert.ok(matchHeadlight);
  assert.equal(matchHeadlight.price, 7500);

  // Stock item with no price still matches and returns null price
  const matchBumper = findMatchingStockListing(sellerStock, {
    partName: 'إكصدام أمامي',
    category: 'صاج ودوكو',
    subcategory: 'إكصدام أمامي',
    make: 'toyota',
    model: 'corolla',
    year: '2016'
  });
  assert.ok(matchBumper);
  assert.equal(findMatchingStockPrice(sellerStock, {
    partName: 'إكصدام أمامي',
    category: 'صاج ودوكو',
    subcategory: 'إكصدام أمامي',
    make: 'toyota',
    model: 'corolla',
    year: '2016'
  }), null);

  // Non-matching part or vehicle returns null
  assert.equal(findMatchingStockListing(sellerStock, {
    partName: 'دينامو',
    category: 'كهرباء',
    subcategory: 'دينامو',
    make: 'toyota',
    model: 'corolla',
    year: '2016'
  }), null);
});

test('quick half/full car import modal includes editable price and trade-price fields, no part-number field', async () => {
  for (const relPath of ['../seller_product_import/code.html']) {
    const html = `${await readFile(new URL(relPath, import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8')}`;
    assert.ok(html.includes('id="quick-import-modal"'), `${relPath} has quick-import-modal`);
    assert.ok(html.includes('part-price-input'), `${relPath} renders editable price input in modal`);
    assert.ok(!html.includes('part-number-input'), `${relPath} has no partNumber input (OEM removed)`);
    assert.ok(html.includes('سعر الورشة'), `${relPath} offers optional workshop price`);
    assert.ok(html.includes('findMatchingStockListing'), `${relPath} looks up matching stock items`);
  }
});

test('normalizes Arabic and English make/model names in CSV imports to canonical catalog slugs', () => {
  const csv = [
    'partName,partNumber,make,model,year,price',
    'كباس تكييف,AC-101,تويوتا,كورولا,2017,4200',
    'فانوس أمامي,HL-202,هيونداى,النترا CN7,2022,3800',
    'مرآة جانبية,MR-303,نيسان,صنى,2020,1500'
  ].join('\r\n');

  const rows = parseImportRows(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].make, 'toyota');
  assert.equal(rows[0].model, 'corolla_e170');
  assert.equal(rows[1].make, 'hyundai');
  assert.equal(rows[1].model, 'elantra_cn7');
  assert.equal(rows[2].make, 'nissan');
  assert.equal(rows[2].model, 'sunny_n17');
  rows.forEach(row => assert.equal(validateImportRow(row).isValid, true));

  // Bilingual stock matching finds legacy 'corolla' stock when searching canonical 'corolla_e170'
  const match = findMatchingStockListing(
    [{ id: 's1', partName: 'كباس تكييف', make: 'toyota', model: 'corolla', year: '2014-2019', price: 4200, partNumber: 'AC-101' }],
    { partName: 'كباس تكييف', make: 'تويوتا', model: 'corolla_e170', year: '2017' }
  );
  assert.ok(match);
  assert.equal(match.price, 4200);
});

test('formatCompactYearField compacts long multi-year lists within the 40-char listings_year_check limit and parseYearField/matchesYear support mixed ranges', () => {
  // Exact user scenario: 12 consecutive years (70 chars raw -> 9 chars compact)
  const twelveYears = '2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027';
  assert.equal(formatCompactYearField(twelveYears), '2016-2027');
  assert.ok(formatCompactYearField(twelveYears).length <= 40);

  // Multiple disjoint ranges stay compact and searchable
  const splitRanges = formatCompactYearField(['2016', '2017', '2018', '2020', '2021', '2022']);
  assert.equal(splitRanges, '2016-2018, 2020-2022');
  const parsedSplit = parseYearField(splitRanges);
  assert.equal(parsedSplit.isValid, true);
  assert.deepEqual(parsedSplit.years, ['2016', '2017', '2018', '2020', '2021', '2022']);
  assert.equal(matchesYear(splitRanges, '2017'), true);
  assert.equal(matchesYear(splitRanges, '2019'), false);
  assert.equal(matchesYear(splitRanges, '2021'), true);

  // Highly fragmented selection exceeding 40 chars collapses safely to min-max span
  const scattered = Array.from({ length: 15 }, (_, idx) => String(1990 + idx * 2));
  const compactedScattered = formatCompactYearField(scattered);
  assert.equal(compactedScattered, '1990-2018');
  assert.ok(compactedScattered.length <= 40);
  assert.equal(validateImportRow({ partName: 'إكصدام أمامي', make: 'toyota', model: 'yaris', year: compactedScattered }).isValid, true);
});

test('parses semicolon-delimited CSV and Arabic headers with Excel dropdown prefixes', () => {
  const csv = [
    'اسم القطعة *;الماركة *;الموديل *;سنة الصنع *;التصنيف;نوع القطعة;حالة القطعة;درجة الحالة (للاستيراد);بلد التصنيع (للجديد);السعر (ج.م);الضمان (أيام);الكمية',
    'اسكترا كهرباء كاملة;تويوتا;تويوتا | كورولا (2014-2019) E170;٢٠١٤-٢٠١٩;عفشة;عفشة | دركسيون (جريدة);استيراد (مستعمل أصلي);ممتازة (كسر زيرو);;٦٩٠٠;14;2',
    'مساعدين أمامي;;هيونداي | إلنترا AD (2017-2020);2019;;عفشة | مساعدين أمامي;جديد;;كوريا الجنوبية;5100;30;1'
  ].join('\r\n');

  const rows = parseImportRows(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].make, 'toyota');
  assert.equal(rows[0].model, 'corolla_e170');
  assert.equal(rows[0].year, '2014-2019');
  assert.equal(rows[0].category, 'عفشة ودركسيون');
  assert.equal(rows[0].subcategory, 'اسكترا');
  assert.equal(rows[0].position, '');
  assert.equal(rows[0].partType, 'used');
  assert.equal(rows[0].conditionGrade, 'perfect');
  assert.equal(rows[0].price, '6900');
  assert.equal(validateImportRow(rows[0]).isValid, true);

  // Auto-fills make and category from "الماركة | الموديل" and "التصنيف | نوع القطعة" and infers directional position
  assert.equal(rows[1].make, 'hyundai');
  assert.equal(rows[1].model, 'elantra_ad');
  assert.equal(rows[1].category, 'عفشة ودركسيون');
  assert.equal(rows[1].subcategory, 'مساعد');
  assert.equal(rows[1].position, 'front_set');
  assert.equal(rows[1].partType, 'new');
  assert.equal(rows[1].manufacturerCountry, 'كوريا الجنوبية');
  assert.equal(validateImportRow(rows[1]).isValid, true);
});

test('validates dynamic position requirements for directional vs non-directional sub-parts in CSV imports', () => {
  const base = { partName: 'مساعد أصلي', make: 'toyota', model: 'corolla_e170', year: '2018', price: '1800' };

  // Directional part (4_corners) requires a valid position
  assert.equal(validateImportRow({ ...base, category: 'عفشة ودركسيون', subcategory: 'مساعد', position: '' }).isValid, false);
  assert.equal(validateImportRow({ ...base, category: 'عفشة ودركسيون', subcategory: 'مساعد', position: 'front_right' }).isValid, true);
  assert.equal(validateImportRow({ ...base, category: 'عفشة ودركسيون', subcategory: 'مساعد', position: 'أمامي يمين' }).isValid, true);
  assert.equal(validateImportRow({ ...base, category: 'عفشة ودركسيون', subcategory: 'مساعد', position: 'pair' }).isValid, false);

  // Directional part (front_rear) accepts front / rear / full_set only
  assert.equal(validateImportRow({ ...base, partName: 'تيل فرامل', category: 'فرامل', subcategory: 'تيل فرامل', position: '' }).isValid, false);
  assert.equal(validateImportRow({ ...base, partName: 'تيل فرامل', category: 'فرامل', subcategory: 'تيل فرامل', position: 'front' }).isValid, true);
  assert.equal(validateImportRow({ ...base, partName: 'تيل فرامل', category: 'فرامل', subcategory: 'تيل فرامل', position: 'front_right' }).isValid, false);

  // Directional part (left_right) accepts right / left / pair only
  assert.equal(validateImportRow({ ...base, partName: 'مراية باب', category: 'فوانيس ومرايات', subcategory: 'مراية باب', position: 'right' }).isValid, true);
  assert.equal(validateImportRow({ ...base, partName: 'مراية باب', category: 'فوانيس ومرايات', subcategory: 'مراية باب', position: 'pair' }).isValid, true);
  assert.equal(validateImportRow({ ...base, partName: 'مراية باب', category: 'فوانيس ومرايات', subcategory: 'مراية باب', position: 'front' }).isValid, false);

  // Non-directional part (position_type === "none") passes with empty position
  assert.equal(validateImportRow({ ...base, partName: 'اسكترا', category: 'عفشة ودركسيون', subcategory: 'اسكترا', position: '' }).isValid, true);
});

test('Excel (.xlsx) template includes native Data Validation dropdowns and round-trips through /api/import/parse-xlsx', async t => {
  const { default: ExcelJS } = await import('exceljs');
  const { createApp } = await import('../server.js');
  const { validateSpreadsheetFile } = await import('../src/shared/lib/limits-and-guards.js');

  // Client-side file validator accepts both .xlsx and .csv
  assert.deepEqual(
    validateSpreadsheetFile({ name: 'parts.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 12_000 }),
    { valid: true, format: 'xlsx' }
  );
  assert.deepEqual(
    validateSpreadsheetFile({ name: 'parts.csv', type: 'text/csv', size: 2_000 }),
    { valid: true, format: 'csv' }
  );
  assert.throws(() => validateSpreadsheetFile({ name: 'malware.exe', type: 'application/octet-stream', size: 500 }));

  const app = createApp({
    verifyIdToken: async () => ({ uid: 'seller-1', isAnonymous: false }),
    resolveAdmin: async () => ({ isAdmin: false }),
    getAdminClient: () => ({ from: () => ({ select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: { id: 'seller-1', is_suspended: false }, error: null }; } }) }),
    logger: { error() {}, warn() {}, info() {} }
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  // 1. Download template workbook
  const tplRes = await fetch(`${base}/api/import-template.xlsx`);
  assert.equal(tplRes.status, 200);
  assert.match(tplRes.headers.get('content-type') || '', /spreadsheetml\.sheet/);
  const buf = Buffer.from(await tplRes.arrayBuffer());
  assert.equal(buf[0], 0x50); // 'P'
  assert.equal(buf[1], 0x4b); // 'K'

  // 2. Verify workbook sheets and native dropdown Data Validations on editable rows
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const dataSheet = wb.getWorksheet('قائمة القطع');
  const lookupSheet = wb.getWorksheet('القوائم');
  const guideSheet = wb.getWorksheet('دليل الاستخدام');
  assert.ok(dataSheet, 'has data sheet');
  assert.ok(lookupSheet, 'has lookup sheet');
  assert.ok(guideSheet, 'has guide sheet');
  assert.equal(lookupSheet.state, 'hidden');

  // Verify dropdown validations exist on make (B), model (C), year (D), engineCC (E), category (F), subcategory (G),
  // position (H), partType (I), conditionGrade (J), manufacturerCountry (K), warrantyDays (M), quantity (N)
  for (const cellRef of ['B2', 'C2', 'D2', 'E2', 'F2', 'G2', 'H2', 'I2', 'J2', 'K2', 'M2', 'N2', 'B501', 'C501', 'E501']) {
    const dv = dataSheet.getCell(cellRef).dataValidation;
    assert.ok(dv && dv.type === 'list', `expected list dropdown validation on ${cellRef}`);
    assert.ok(Array.isArray(dv.formulae) && dv.formulae[0].includes("'القوائم'!"), `expected lookup range formula on ${cellRef}`);
  }

  // 3. Round-trip upload via POST /api/import/parse-xlsx
  // Unauthenticated parse is rejected (no free Excel-parser CPU)
  const unauthRes = await fetch(`${base}/api/import/parse-xlsx`, {
    method: 'POST',
    headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    body: buf
  });
  assert.equal(unauthRes.status, 401);

  const parseRes = await fetch(`${base}/api/import/parse-xlsx`, {
    method: 'POST',
    headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', Authorization: 'Bearer seller-token' },
    body: buf
  });
  assert.equal(parseRes.status, 200);
  const parsed = await parseRes.json();
  assert.equal(parsed.rowCount, 3);
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows[0].make, 'toyota');
  assert.equal(parsed.rows[0].model, 'corolla_e170');
  assert.equal(parsed.rows[0].partType, 'used');
  assert.equal(parsed.rows[0].conditionGrade, 'perfect');
  assert.equal(parsed.rows[2].make, 'hyundai');
  assert.equal(parsed.rows[2].model, 'elantra_ad');
  assert.equal(parsed.rows[2].partType, 'new');
  assert.equal(parsed.rows[2].manufacturerCountry, 'كوريا الجنوبية');
  parsed.rows.forEach((row, idx) => {
    const v = validateImportRow(row);
    assert.equal(v.isValid, true, `sample Excel row ${idx + 1} should be valid: ${v.errors.join(', ')}`);
  });

  // 4. Reject non-xlsx binary payload with 400
  const badRes = await fetch(`${base}/api/import/parse-xlsx`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', Authorization: 'Bearer seller-token' },
    body: Buffer.from('not an excel file')
  });
  assert.equal(badRes.status, 400);
});

test('quick-import presets include all canonical catalog parts for full_car and comprehensive front_half / rear_half lists that all validate cleanly', () => {
  const frontParts = buildQuickImportPresetParts('front_half');
  const rearParts = buildQuickImportPresetParts('rear_half');
  const fullParts = buildQuickImportPresetParts('full_car');

  assert.ok(frontParts.length >= 80, `front_half should include full front parts list (got ${frontParts.length})`);
  assert.ok(rearParts.length >= 30, `rear_half should include full rear parts list (got ${rearParts.length})`);
  assert.ok(fullParts.length >= frontParts.length + rearParts.length - 5, `full_car should cover all front and rear parts (got ${fullParts.length})`);

  const fullPartIds = new Set(fullParts.map(p => p.partId));
  const missingCanonical = CATALOG_PARTS.filter(p => !fullPartIds.has(p.id));
  assert.deepEqual(missingCanonical, [], 'full_car preset should cover 100% of canonical CATALOG_PARTS');

  for (const [presetName, parts] of [['front_half', frontParts], ['rear_half', rearParts], ['full_car', fullParts]]) {
    for (const part of parts) {
      const validation = validateImportRow({
        partName: part.partName,
        make: 'toyota',
        model: 'corolla_e170',
        year: '2018-2019',
        category: part.category,
        subcategory: part.subcategory,
        position: part.position,
        partType: 'used',
        conditionGrade: 'good',
        quantity: '1'
      });
      assert.equal(validation.isValid, true, `${presetName} -> ${part.partName} failed validation: ${validation.errors.join(', ')}`);
    }
  }
});

test('seller_product_import hero uses clean neutral buttons without CSV template link and quick-import modal uses collapsed category accordions', async () => {
  const html = `${await readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8')}`;

  // Hero banner button redesign + CSV template link hidden
  assert.ok(!html.includes('<span>قالب CSV</span>'), 'CSV template button should be hidden from the hero banner');
  const xlsxBtnMatch = html.match(/<a[^>]*id="download-xlsx-template-btn"[^>]*>/);
  assert.ok(xlsxBtnMatch, 'Excel template button should exist');
  assert.ok(!xlsxBtnMatch[0].includes('bg-emerald-700'), 'Excel template button should not use solid dark green fill');
  const sampleBtnMatch = html.match(/<button[^>]*id="load-sample-btn"[^>]*>/);
  assert.ok(sampleBtnMatch, 'Sample import button should exist');
  assert.ok(!sampleBtnMatch[0].includes('bg-primary text-white'), 'Sample import button should be a neutral button, not solid black');

  // Collapsed category accordions with master category checkboxes & all parts checked by default
  assert.ok(html.includes('buildQuickImportPresetParts(type)'), 'Uses complete quick-import presets module');
  assert.ok(html.includes('class="category-master-checkbox'), 'Renders category-level master checkbox to check/uncheck entire category');
  assert.ok(html.includes('class="category-accordion-panel hidden'), 'Main categories start collapsed by default');
  assert.ok(html.includes('aria-expanded="false"'), 'Accordion toggle starts collapsed (aria-expanded="false")');
  assert.ok(html.includes('id="quick-import-toggle-all-btn"'), 'Modal toolbar includes select/deselect all toggle');
  assert.ok(html.includes('id="quick-import-expand-all-btn"'), 'Modal toolbar includes expand/collapse all toggle');
  assert.match(html, /\/src\/shared\/lib\/seller-locale\.js['\"]/, 'seller_product_import loads seller-locale.js at its canonical URL');
});

test('bulk import preserves New partType across CSV header aliases, spelling variants, and country inference', () => {
  const csv = [
    'اسم القطعة,الماركة,الموديل,سنة الصنع,الحالة,بلد التصنيع',
    'طقم بوجيهات إيريديوم,تويوتا,كورولا,2019,جديده,اليابان',
    'فلتر هواء أصلي,هيونداي,إلنترا AD,2020,,كوريا الجنوبية',
    'فانوس أمامي,كيا,سيراتو K3,2016,استيراد,'
  ].join('\r\n');

  const rows = parseImportRows(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].partType, 'new');
  assert.equal(rows[0].manufacturerCountry, 'اليابان');
  assert.equal(validateImportRow(rows[0]).isValid, true);

  assert.equal(rows[1].partType, 'new');
  assert.equal(rows[1].manufacturerCountry, 'كوريا الجنوبية');
  assert.equal(validateImportRow(rows[1]).isValid, true);

  assert.equal(rows[2].partType, 'used');
  assert.equal(validateImportRow(rows[2]).isValid, true);
});




