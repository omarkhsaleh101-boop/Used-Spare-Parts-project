import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  initHomeTrustedSellers,
  renderTrustedSellerCard,
  selectTrustedSellers
} from '../src/features/seller/home-trusted-sellers.js';

const homeHtml = await readFile(new URL('../home_page/code.html', import.meta.url), 'utf8');
const enLocale = JSON.parse(await readFile(new URL('../locales/en.json', import.meta.url), 'utf8'));

const seller = (overrides = {}) => ({
  id: 'seller-1',
  storeName: 'مركز النور لقطع الغيار',
  governorate: 'القاهرة',
  area: 'مدينة نصر',
  isVerified: true,
  stockedVehicles: [{
    makeAr: 'تويوتا',
    makeEn: 'Toyota',
    models: [{ modelAr: 'كورولا', modelEn: 'Corolla' }]
  }],
  categories: ['مواتير'],
  activeListingsCount: 42,
  ratingSummary: { average: 4.8, count: 3 },
  ...overrides
});

function fakeSectionAndGrid() {
  const classes = new Set();
  const section = {
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name)
    },
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = value; },
    removeAttribute(name) { delete this.attrs[name]; }
  };
  const grid = { innerHTML: '<div class="home-trusted-seller-skeleton"></div>', attrs: {},
    setAttribute(name, value) { this.attrs[name] = value; } };
  return { section, grid };
}

test('home page has no hard-coded merchants or invented merchant stats', () => {
  assert.doesNotMatch(homeHtml, /الحاج مصطفى|مركز الفرسان|الأسطى محمد نجم|العالمية لقطع تويوتا/);
  assert.doesNotMatch(homeHtml, /450 تاجر|\+450|99\.\d%|98\.\d%|97\.\d%|قطعة بالمخزن|قطعة نادرة|نسبة الالتزام بالضمان/);
  assert.match(homeHtml, /id="home-trusted-sellers-grid"/);
  assert.match(homeHtml, /home-trusted-seller-skeleton/);
  assert.match(homeHtml, /initHomeTrustedSellers/);
  assert.ok(enLocale['شوف مخزن التاجر'], 'en.json missing translation for card link');
});

test('selectTrustedSellers keeps only verified sellers, caps at 4, rated first', () => {
  const sellers = [
    seller({ id: 'unverified', isVerified: false, ratingSummary: { average: 5, count: 99 } }),
    seller({ id: 'unrated', ratingSummary: { average: 0, count: 0 }, activeListingsCount: 500 }),
    seller({ id: 'low', ratingSummary: { average: 4.1, count: 2 } }),
    seller({ id: 'high', ratingSummary: { average: 4.9, count: 1 } }),
    seller({ id: 'mid', ratingSummary: { average: 4.5, count: 7 } }),
    seller({ id: 'extra', ratingSummary: { average: 4.0, count: 1 } }),
    seller({ id: '', storeName: 'بدون معرف' })
  ];
  assert.deepEqual(
    selectTrustedSellers(sellers).map(s => s.id),
    ['high', 'mid', 'low', 'extra']
  );
});

test('card renders real fields escaped, with profile link and no counts', () => {
  const html = renderTrustedSellerCard(seller({
    storeName: '<img src=x onerror=alert(1)> متجر',
    governorate: 'الجيزة<script>',
    photoUrl: 'javascript:alert(1)'
  }));
  assert.doesNotMatch(html, /<img|onerror="|javascript:/);
  assert.match(html, /&lt;img/);
  assert.match(html, /href="\/seller_profile\?id=seller-1"/);
  assert.match(html, /تاجر موثق/);
  assert.match(html, /تويوتا كورولا/);
  assert.match(html, /data-verified-seller-badge[\s\S]*?تاجر موثق[\s\S]*?4\.8[\s\S]*?\(<span[^>]*>3 تقييم<\/span>\)/);
  // Action buttons are grouped in a compact bottom-aligned footer with icon-only favorite.
  assert.doesNotMatch(html, /<article[^>]*justify-between/);
  assert.match(html, /<div class="mt-auto pt-3 flex items-center gap-2">[\s\S]*?شوف مخزن التاجر[\s\S]*?data-favourite-seller[\s\S]*?w-\[44px\][\s\S]*?<\/div>\s*<\/article>/);
  assert.doesNotMatch(html, /data-favourite-seller-label/);
  assert.doesNotMatch(html, /text-left/);
  // No inventory/stock counts or warranty percentages on the card.
  assert.doesNotMatch(html, /42|بالمخزن|%|قطعة متاحة/);
});

test('rating is omitted when the seller has no real ratings', () => {
  const html = renderTrustedSellerCard(seller({ ratingSummary: { average: 0, count: 0 } }));
  assert.doesNotMatch(html, /تقييم|data-icon="star"|>star</);
});

test('init renders sellers from the API and unhides the section', async () => {
  const { section, grid } = fakeSectionAndGrid();
  const fetchFn = async url => {
    assert.match(String(url), /\/api\/sellers$/);
    return { ok: true, json: async () => ({ sellers: [seller(), seller({ id: 's2', storeName: 'متجر تاني' })], total: 2 }) };
  };
  const result = await initHomeTrustedSellers({ section, grid, fetchFn });
  assert.equal(result.length, 2);
  assert.match(grid.innerHTML, /data-trusted-seller-card/);
  assert.equal(section.classList.contains('hidden'), false);
  assert.equal(grid.attrs['aria-busy'], 'false');
});

test('init hides the section on empty, error, and failed responses', async () => {
  for (const fetchFn of [
    async () => ({ ok: true, json: async () => ({ sellers: [], total: 0 }) }),
    async () => ({ ok: true, json: async () => ({ sellers: [seller({ isVerified: false })] }) }),
    async () => ({ ok: false, json: async () => ({ error: 'x' }) }),
    async () => { throw new Error('network'); }
  ]) {
    const { section, grid } = fakeSectionAndGrid();
    const result = await initHomeTrustedSellers({ section, grid, fetchFn });
    assert.deepEqual(result, []);
    assert.equal(section.classList.contains('hidden'), true);
    assert.equal(grid.innerHTML, '');
  }
});

test('init hides the section when the sellers fetch hangs (never stuck loading)', async () => {
  const { section, grid } = fakeSectionAndGrid();
  const fetchFn = () => new Promise(() => {}); // never resolves
  const result = await initHomeTrustedSellers({ section, grid, fetchFn, timeoutMs: 20 });
  assert.deepEqual(result, []);
  assert.equal(section.classList.contains('hidden'), true);
  assert.equal(grid.innerHTML, '');
  assert.equal(grid.attrs['aria-busy'], 'false');
});

test('home trusted sellers init is not blocked by a static supabase-client import', () => {
  const trustedBlock = homeHtml.match(/<script type="module">\s*import \{ initHomeTrustedSellers \}[\s\S]*?<\/script>/)?.[0] || '';
  assert.ok(trustedBlock, 'trusted sellers init script block missing');
  assert.doesNotMatch(trustedBlock, /supabase-client/);
});
