import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const FAKE = /الحاج مصطفى|مركز الفرسان|الأسطى محمد نجم|العالمية لقطع|Al-Forsan|450\+|120\+|\+18%/;

test('user-facing pages contain no fake merchant names or invented stats', async () => {
  const files = [
    'login/code.html',
    'product_info_page/code.html',
    'src/features/listings/product-info.page.js',
    'listing_page/code.html',
    'src/features/listings/listing-page.page.js',
    'home_page/code.html',
    'src/features/listings/product-card.js',
    'src/features/listings/dummy-catalog.js',
    'locales/en.json'
  ];
  for (const file of files) {
    const text = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, FAKE, `${file} must not present fake merchants/stats`);
  }
});

test('seller fallbacks are truthful generics, demo sellers are labelled and unverified', async () => {
  const [card, dummy, login] = await Promise.all([
    readFile(new URL('../src/features/listings/product-card.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/listings/dummy-catalog.js', import.meta.url), 'utf8'),
    readFile(new URL('../login/code.html', import.meta.url), 'utf8')
  ]);
  assert.match(card, /تاجر على سوق الأصلي/);
  assert.match(dummy, /تاجر تجريبي ١ \(بيانات عرض\)/);
  assert.doesNotMatch(dummy, /isVerified: true/);
  assert.match(login, /إزاي البيع بيشتغل؟/);
});
