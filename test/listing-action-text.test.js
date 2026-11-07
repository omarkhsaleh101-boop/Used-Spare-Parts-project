import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('product listing screen displays "طلب شراء" instead of "تفاصيل القطعة" for product action', async () => {
  const codeHtml = await readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8');

  assert.ok(
    codeHtml.includes('طلب شراء'),
    'listing_page/code.html contains "طلب شراء"'
  );
  assert.ok(
    !codeHtml.includes('تفاصيل القطعة'),
    'listing_page/code.html does not contain "تفاصيل القطعة"'
  );
});
