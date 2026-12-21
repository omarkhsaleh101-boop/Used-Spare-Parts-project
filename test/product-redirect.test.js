import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('single product creation redirects to seller products listing view', async () => {
  const codeJs = await readFile(new URL('../src/features/seller/seller-product-creation.page.js', import.meta.url), 'utf8');

  assert.match(
    codeJs,
    /window\.location\.href\s*=\s*['"]\/seller_dashboard\?view=products['"]/,
    'seller-product-creation.page.js redirects to /seller_dashboard?view=products after creation'
  );
});

test('bulk product import redirects to seller products listing view', async () => {
  const codeJs = await readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8');

  assert.match(
    codeJs,
    /window\.location\.href\s*=\s*['"]\/seller_dashboard\?view=products['"]/,
    'seller-product-import.page.js redirects to /seller_dashboard?view=products after import'
  );
});
