import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  initHomeAvailableParts,
  renderAvailablePartCard,
  selectAvailableParts
} from '../home-available-parts.js';

const real = (overrides = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  partName: 'دينامو',
  make: 'هيونداي',
  model: 'النترا',
  year: '2019',
  price: 2500,
  sellerName: 'محل <script>alert(1)</script>',
  photoUrls: ['https://cdn.example.com/part.jpg'],
  status: 'approved',
  isAvailable: true,
  quantity: 2,
  createdAt: '2026-12-16T00:00:00Z',
  ...overrides
});

test('available parts row shows real parts with real photos (price optional)', () => {
  const selected = selectAvailableParts([
    real(),
    real({ id: 'dummy-v2__x', isVirtualDummy: true }),
    real({ id: '22222222-2222-4222-8222-222222222222', price: 0 }),
    real({ id: '33333333-3333-4333-8333-333333333333', photoUrls: ['/assets/part-placeholders/alternator.svg'] }),
    real({ id: '44444444-4444-4444-8444-444444444444', isAvailable: false }),
    real({ id: '55555555-5555-4555-8555-555555555555', quantity: 0 }),
    real({ id: '66666666-6666-4666-8666-666666666666', status: 'pending' })
  ]);
  assert.equal(selected.length, 2, 'priced + no-price (السعر عند التواصل) both show');
  const html = renderAvailablePartCard(selected[0]);
  assert.match(html, /2,500 ج\.م/);
  assert.match(html, /\/product_info_page\?id=11111111/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
});

test('available parts section hides when empty or fetch fails', async () => {
  const makeEl = () => ({
    innerHTML: 'x',
    classList: { added: [], add(c) { this.added.push(c); }, remove() {} },
    setAttribute() {},
    removeAttribute() {}
  });
  for (const fetchListings of [async () => [], async () => { throw new Error('down'); }]) {
    const section = makeEl();
    const grid = makeEl();
    assert.deepEqual(await initHomeAvailableParts({ section, grid, fetchListings }), []);
    assert.ok(section.classList.added.includes('hidden'));
    assert.equal(grid.innerHTML, '');
  }
});

test('landing has FAQ, prominent request banner, and no chips/CTA/numbers regressions', async () => {
  const home = await readFile(new URL('../home_page/code.html', import.meta.url), 'utf8');
  assert.doesNotMatch(home, /id="available-parts-section"/);
  assert.doesNotMatch(home, /قطع متاحة للشراء/);
  assert.doesNotMatch(home, /home-available-parts\.js/);
  assert.match(home, /id="faq-section"/);
  assert.equal((home.match(/<details/g) || []).length, 5);
  assert.match(home, /إمتى بدفع؟/);
  assert.match(home, /id="custom-request-banner"[\s\S]*?href="#custom-request-section"/);
  assert.doesNotMatch(home, /ابحث الآن/);
});

test('available parts section hides when the listings fetch hangs (never stuck loading)', async () => {
  const makeEl = () => ({
    innerHTML: 'x',
    attrs: {},
    classList: { added: [], add(c) { this.added.push(c); }, remove() {} },
    setAttribute(name, value) { this.attrs[name] = value; },
    removeAttribute() {}
  });
  const section = makeEl();
  const grid = makeEl();
  const fetchListings = () => new Promise(() => {}); // hung import/query
  assert.deepEqual(await initHomeAvailableParts({ section, grid, fetchListings, timeoutMs: 20 }), []);
  assert.ok(section.classList.added.includes('hidden'));
  assert.equal(grid.innerHTML, '');
  assert.equal(grid.attrs['aria-busy'], 'false');
});
