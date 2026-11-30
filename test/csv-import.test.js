import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseCsv, parseImportRows, validateImportRow, exportListingsToCsv, findMatchingStockListing, findMatchingStockPrice, parseYearField, formatCompactYearField, matchesYear } from '../csv-import.js';
import { escapeHtml } from '../html-utils.js';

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

test('exportListingsToCsv exports listing array with backend id column', () => {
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
  assert.ok(exported.startsWith('id,partName,partNumber,make,model,year,category,subcategory,source,price,warrantyDays,quantity,photoUrl'));
  assert.ok(exported.includes('item_123'));
  assert.ok(exported.includes('"كباس تكييف, أصلي"'));
  assert.ok(exported.includes('OEM-9988'));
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
      partNumber: '+12345',
      make: 'kia',
      model: 'cerato',
      year: '2015',
      source: '@SUM(1+1)',
      price: 1000,
      warrantyDays: 14,
      quantity: 1
    }
  ]);
  const rows = parseImportRows(exported);
  assert.equal(rows[0].partName, "'=CMD|' /C calc'!A0");
  assert.equal(rows[0].partNumber, "'+12345");
  assert.equal(rows[0].source, "'@SUM(1+1)");
});

test('findMatchingStockListing and findMatchingStockPrice match identical stock products and extract price and partNumber', () => {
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
  assert.equal(matchEngine.partNumber, 'ENG-COR-2016');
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
  assert.equal(matchHeadlight.partNumber, 'HL-COR-1419');

  // Stock item with partNumber but no price (price: 0) still returns partNumber and null price
  const matchBumper = findMatchingStockListing(sellerStock, {
    partName: 'إكصدام أمامي',
    category: 'صاج ودوكو',
    subcategory: 'إكصدام أمامي',
    make: 'toyota',
    model: 'corolla',
    year: '2016'
  });
  assert.ok(matchBumper);
  assert.equal(matchBumper.partNumber, 'BMP-COR-2016');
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

test('quick half/full car import modal includes editable price and partNumber fields prefilled from stock', async () => {
  for (const relPath of ['../seller_product_import/code.html']) {
    const html = await readFile(new URL(relPath, import.meta.url), 'utf8');
    assert.ok(html.includes('id="quick-import-modal"'), `${relPath} has quick-import-modal`);
    assert.ok(html.includes('part-price-input'), `${relPath} renders editable price input in modal`);
    assert.ok(html.includes('part-number-input'), `${relPath} renders editable partNumber input in modal`);
    assert.ok(html.includes('الرقم التعريفي (اختياري)'), `${relPath} labels partNumber as الرقم التعريفي (اختياري)`);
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


