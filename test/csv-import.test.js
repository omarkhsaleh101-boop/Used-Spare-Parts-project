import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseCsv, parseImportRows, validateImportRow } from '../csv-import.js';
import { escapeHtml } from '../html-utils.js';

test('parses quoted commas, escaped quotes, and multiline fields', () => {
  const rows = parseImportRows('\uFEFFpartName,make,model,price,fitmentEvidence\r\n"قطعة, ""أصلية""",toyota,corolla,100,"line 1\nline 2"\r\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].partName, 'قطعة, "أصلية"');
  assert.equal(rows[0].fitmentEvidence, 'line 1\nline 2');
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

test('requires a finite whole quantity and a complete positive price', () => {
  const base = { partName: 'part', make: 'toyota', model: 'corolla', price: '10' };
  for (const price of ['', '0', '-1', '123junk', 'Infinity']) {
    assert.equal(validateImportRow({ ...base, price }).isValid, false, price);
  }
  for (const quantity of ['0', '-1', '1.5', '12abc', '9007199254740992']) {
    assert.equal(validateImportRow({ ...base, quantity }).isValid, false, quantity);
  }
  assert.equal(validateImportRow({ ...base, quantity: '3' }).isValid, true);
  assert.equal(validateImportRow(base).isValid, true);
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
