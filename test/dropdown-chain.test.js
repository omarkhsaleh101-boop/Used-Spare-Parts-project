import test from 'node:test';
import assert from 'node:assert/strict';
import { openSelectDropdown } from '../html-utils.js';
import { readFileSync } from 'node:fs';

test('openSelectDropdown focuses element and calls showPicker if available', () => {
  let focused = false;
  let pickerCalled = false;

  const mockSelect = {
    disabled: false,
    focus() {
      focused = true;
    },
    showPicker() {
      pickerCalled = true;
    }
  };

  openSelectDropdown(mockSelect);
  assert.equal(focused, true);
  assert.equal(pickerCalled, true);
});

test('openSelectDropdown ignores disabled or null elements without throwing', () => {
  assert.doesNotThrow(() => openSelectDropdown(null));
  assert.doesNotThrow(() => openSelectDropdown(undefined));

  let focused = false;
  let pickerCalled = false;
  const disabledSelect = {
    disabled: true,
    focus() {
      focused = true;
    },
    showPicker() {
      pickerCalled = true;
    }
  };

  openSelectDropdown(disabledSelect);
  assert.equal(focused, false);
  assert.equal(pickerCalled, false);
});

test('openSelectDropdown gracefully catches showPicker and focus exceptions', () => {
  const throwingSelect = {
    disabled: false,
    focus() {
      throw new Error('focus failed');
    },
    showPicker() {
      throw new Error('showPicker not allowed');
    }
  };

  assert.doesNotThrow(() => openSelectDropdown(throwingSelect));
});

test('seller_product_creation triggers openSelectDropdown for subcategory, model, year, and category', () => {
  const content = readFileSync(new URL('../seller_product_creation/code.html', import.meta.url), 'utf-8');
  assert.match(content, /openSelectDropdown\(subcategorySelect\)/);
  assert.match(content, /openSelectDropdown\(modelSelect\)/);
  assert.match(content, /openSelectDropdown\(yearSelect\)/);
  assert.match(content, /openSelectDropdown\(categorySelect\)/);
  assert.match(content, /id="create-year-menu"/);
  assert.match(content, /for \(let yr = startYear; yr <= endYear; yr\+\+\)/);
});

test('parts-search-ui.js triggers openSelectDropdown for dependent dropdowns', () => {
  const content = readFileSync(new URL('../parts-search-ui.js', import.meta.url), 'utf-8');
  assert.match(content, /openSelectDropdown\(part\)/);
  assert.match(content, /openSelectDropdown\(model\)/);
  assert.match(content, /openSelectDropdown\(year\)/);
  assert.match(content, /openSelectDropdown\(category\)/);
});

test('html-utils.js opens a floating listbox menu for native select elements so chained dropdowns work in all browsers and iframes', () => {
  const content = readFileSync(new URL('../html-utils.js', import.meta.url), 'utf-8');
  assert.match(content, /data-chained-select-menu/);
  assert.match(content, /role', 'listbox'/);
  assert.match(content, /export function closeSelectDropdown/);
  assert.match(content, /new Event\('change', \{ bubbles: true \}\)/);
});

test('seller_account triggers openSelectDropdown for areaSelect', () => {
  const content = readFileSync(new URL('../seller_account/code.html', import.meta.url), 'utf-8');
  assert.match(content, /openSelectDropdown\(areaSelect\)/);
});

test('seller_product_import triggers openSelectDropdown for chained editing and quick import dropdowns', () => {
  for (const relPath of ['../seller_product_import/code.html']) {
    const content = readFileSync(new URL(relPath, import.meta.url), 'utf-8');
    assert.match(content, /openSelectDropdown\(nextSelect\)/);
    assert.match(content, /openSelectDropdown\(quickImportModel\)/);
    assert.match(content, /openSelectDropdown\(quickImportYear\)/);
    assert.match(content, /openSelectDropdown\(quickImportType\)/);
    assert.match(content, /id="quick-import-year-menu"/);
    assert.match(content, /aria-multiselectable="true"/);
    assert.match(content, /for \(let yr = startYear; yr <= endYear; yr\+\+\)/);
  }
});

test('seller-locale.js positions select dropdown arrows on the left in RTL to avoid overlapping text', () => {
  const content = readFileSync(new URL('../seller-locale.js', import.meta.url), 'utf-8');
  assert.match(content, /html\[dir="rtl"\]\s+select:not\(\[multiple\]\):not\(\[size\]\)/);
  assert.match(content, /background-position:\s*left 0\.5rem center\s*!important/);
  assert.match(content, /padding-left:\s*2\.5rem\s*!important/);
});
