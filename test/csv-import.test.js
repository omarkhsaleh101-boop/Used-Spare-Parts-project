import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseCsv, parseImportRows, validateImportRow } from '../csv-import.js';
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
  for (const price of ['0', '-1', '123junk', 'Infinity']) {
    assert.equal(validateImportRow({ ...base, price }).isValid, false, price);
  }
  for (const field of ['partName', 'partNumber', 'make', 'model', 'year']) {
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
