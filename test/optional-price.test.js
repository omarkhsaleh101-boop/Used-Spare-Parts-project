import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseOptionalPrice, missingPriceItems, missingPriceReminder, confirmMissingPrice
} from '../src/features/listings/optional-price.js';
import { validateDraftForPublish, draftFromSuggestion } from '../src/features/seller/bulk-photo-listing.js';
import { validateWizardStep } from '../src/features/seller/creation-wizard.js';
import { validateImportRow } from '../src/features/seller/csv-import.js';
import { renderMarketplaceProductCard } from '../src/features/listings/product-card.js';

test('parseOptionalPrice: empty/null/legacy-0 = missing, typed 0/negative = error', () => {
  for (const v of ['', '  ', null, undefined, 0]) {
    assert.deepEqual(parseOptionalPrice(v), { ok: true, price: null, missing: true }, String(v));
  }
  for (const v of ['0', '-5', 'abc', '100000001']) {
    const r = parseOptionalPrice(v);
    assert.equal(r.ok, false, v);
    assert.match(r.error, /أكبر من صفر أو سيبه فاضي/);
  }
  assert.deepEqual(parseOptionalPrice('1500'), { ok: true, price: 1500, missing: false });
  assert.deepEqual(parseOptionalPrice(250), { ok: true, price: 250, missing: false });
});

test('reminder lists missing products, confirm gates publish', () => {
  const items = [
    { partName: 'دينامو النترا', price: null },
    { partName: 'فانوس', price: 900 },
    { partName: 'مرش', price: '' }
  ];
  assert.equal(missingPriceItems(items).length, 2);
  const msg = missingPriceReminder(items);
  assert.match(msg, /فيه 2 منتج من غير سعر/);
  assert.match(msg, /دينامو النترا/);
  assert.match(msg, /السعر عند التواصل/);
  assert.doesNotMatch(msg, /فانوس/);
  assert.equal(confirmMissingPrice(items, { confirmFn: () => false }), false);
  assert.equal(confirmMissingPrice(items, { confirmFn: () => true }), true);
  assert.equal(confirmMissingPrice([{ partName: 'x', price: 5 }], { confirmFn: () => false }), true);
  assert.match(missingPriceReminder([{ partName: 'دينامو', price: null }]), /«دينامو» من غير سعر/);
});

const validDraft = {
  partName: 'دينامو', category: 'كهرباء', subcategory: 'دينامو', make: 'هيونداي', model: 'النترا'
};

test('bulk draft publish: no price ok, typed 0 rejected, draft price starts null', () => {
  // category/subcategory pair must be real; fall back to any valid pair via draft check errors
  const noPrice = validateDraftForPublish({ ...validDraft, price: '' });
  assert.ok(!noPrice.errors.some(e => e.includes('سعر')), noPrice.errors.join());
  const zero = validateDraftForPublish({ ...validDraft, price: '0' });
  assert.ok(zero.errors.some(e => e.includes('أكبر من صفر أو سيبه فاضي')));
  assert.equal(draftFromSuggestion(null, {}).price, null);
});

test('wizard step 4: empty price ok, 0 rejected', () => {
  const base = { warrantyDays: 14, quantity: 1, trackInventory: false };
  assert.equal(validateWizardStep(4, { ...base, price: '' }).ok, true);
  assert.equal(validateWizardStep(4, { ...base, price: '0' }).ok, false);
  assert.equal(validateWizardStep(4, { ...base, price: '500' }).ok, true);
});

test('csv import: empty price ok, 0 rejected (batch capture merged into bulk drafts)', () => {
  const csvRow = { partName: 'دينامو', make: 'هيونداي', model: 'النترا', price: '' };
  assert.ok(!validateImportRow(csvRow).errors.some(e => e.includes('price')));
  assert.ok(validateImportRow({ ...csvRow, price: '0' }).errors.some(e => e.includes('أكبر من صفر أو سيبه فاضي')));
});

test('buyer display: null price shows السعر عند التواصل on marketplace card', () => {
  const item = {
    id: 'x1', partName: 'دينامو', make: 'hyundai', model: 'elantra', year: '2015',
    price: null, status: 'approved', isAvailable: true, quantity: 1,
    photoUrls: ['https://example.com/a.jpg'], sellerName: 'تاجر', createdAt: '2026-12-17'
  };
  assert.match(renderMarketplaceProductCard(item), /السعر عند التواصل/);
});

test('migration 036: nullable price, >0 check, legacy 0 -> NULL, guard without price', async () => {
  const sql = await readFile(new URL('../supabase/migrations/036_optional_listing_price.sql', import.meta.url), 'utf8');
  assert.match(sql, /ALTER COLUMN price DROP NOT NULL/);
  assert.match(sql, /CHECK \(price IS NULL OR \(price > 0 AND price <= 100000000\)\)/);
  assert.match(sql, /UPDATE public\.listings SET price = NULL WHERE price = 0;/);
  assert.ok(sql.indexOf('UPDATE public.listings SET price = NULL') < sql.indexOf('ADD CONSTRAINT listings_price_check'),
    'legacy 0 converted before new CHECK');
  assert.doesNotMatch(sql, /coalesce\(NEW\.price/);
  assert.match(sql, /OLD\.status = 'draft' AND NEW\.status IN \('pending', 'approved'\)/);
});

test('every creation page wires the reminder; SW v155', async () => {
  for (const page of [
    'seller_bulk_photo/code.html', 'seller_product_creation/code.html',
    'seller_product_import/code.html', 'seller_dashboard/code.html'
  ]) {
    let src = await readFile(new URL(`../${page}`, import.meta.url), 'utf8');
    if (page === 'seller_bulk_photo/code.html') {
      src += `\n${await readFile(new URL('../src/features/seller/seller-bulk-photo.page.js', import.meta.url), 'utf8')}`;
    } else if (page === 'seller_product_creation/code.html') {
      src += `\n${await readFile(new URL('../src/features/seller/seller-product-creation.page.js', import.meta.url), 'utf8')}`;
    } else if (page === 'seller_product_import/code.html') {
      src += `\n${await readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8')}`;
    } else if (page === 'seller_dashboard/code.html') {
      src += `\n${await readFile(new URL('../src/features/seller/dashboard/inventory-table.js', import.meta.url), 'utf8')}`;
    }
    assert.match(src, /confirmMissingPrice/, page);
    assert.doesNotMatch(src, /لازم تحط سعر أكبر من صفر قبل النشر/, page);
  }
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /seller-app-shell-v179/);
  assert.match(sw, /\/src\/features\/listings\/optional-price\.js/);
  const en = JSON.parse(await readFile(new URL('../locales/en.json', import.meta.url), 'utf8'));
  assert.equal(en['السعر عند التواصل'], 'Price on contact');
});
