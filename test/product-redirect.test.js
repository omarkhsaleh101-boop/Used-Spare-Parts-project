import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('single product creation redirects to seller products listing view', async () => {
  const codeHtml = await readFile(new URL('../seller_product_creation/code.html', import.meta.url), 'utf8');
  const indexHtml = await readFile(new URL('../seller_product_creation/index.html', import.meta.url), 'utf8');

  assert.match(
    codeHtml,
    /window\.location\.href\s*=\s*['"]\/seller_dashboard\?view=products['"]/,
    'seller_product_creation/code.html redirects to /seller_dashboard?view=products after creation'
  );
  assert.match(
    indexHtml,
    /window\.location\.href\s*=\s*['"]\/seller_dashboard\?view=products['"]/,
    'seller_product_creation/index.html redirects to /seller_dashboard?view=products after creation'
  );
});

test('bulk product import redirects to seller products listing view', async () => {
  const codeHtml = await readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8');
  const indexHtml = await readFile(new URL('../seller_product_import/index.html', import.meta.url), 'utf8');

  assert.match(
    codeHtml,
    /window\.location\.href\s*=\s*['"]\/seller_dashboard\?view=products['"]/,
    'seller_product_import/code.html redirects to /seller_dashboard?view=products after import'
  );
  assert.match(
    indexHtml,
    /window\.location\.href\s*=\s*['"]\/seller_dashboard\?view=products['"]/,
    'seller_product_import/index.html redirects to /seller_dashboard?view=products after import'
  );
});
