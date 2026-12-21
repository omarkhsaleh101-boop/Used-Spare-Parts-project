import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const listingData = readFileSync(new URL('../src/features/listings/listing-data.js', import.meta.url), 'utf8');
const listingPage = `${readFileSync(new URL('../listing_page/code.html', import.meta.url), 'utf8')}\n${readFileSync(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')}`;

test('candidate select tiers include status so visibility check passes', () => {
  const tiers = listingData.match(/CANDIDATE_SELECT_TIERS = \[([\s\S]*?)\];/)?.[1] || '';
  const tierCount = (tiers.match(/`/g) || []).length / 2;
  assert.equal(tierCount, 3);
  assert.equal((tiers.match(/\bstatus\b/g) || []).length, 3,
    'every candidate tier must select status (isListingVisibleOnMarketplace requires approved)');
});

test('candidate tiers embed seller_profile via the real seller_profile_id FK', () => {
  assert.doesNotMatch(listingData, /listings_seller_id_fkey/);
  assert.match(listingData, /seller_profiles!seller_profile_id/);
});

test('listing skeleton has a watchdog that replaces it with error + retry', () => {
  assert.match(listingPage, /__listingWatchdog = setTimeout/);
  assert.match(listingPage, /data-skeleton="listings"/);
  assert.match(listingPage, /تعذر تحميل القطع دلوقتي/);
  assert.match(listingPage, /clearTimeout\(window\.__listingWatchdog\)/);
});

test('listing-data is dynamically imported so a 404 errors immediately', () => {
  assert.doesNotMatch(listingPage, /import \{ fetchListingPage \} from "\/src\/features\/listings\/listing-data\.js"/);
  assert.match(listingPage, /import\("\/src\/features\/listings\/listing-data\.js"\)/);
  assert.match(listingPage, /__listingHardReload/);
  assert.match(listingPage, /caches\.delete/);
  assert.match(listingPage, /r\.unregister\(\)/);
});

test('top campaign banner removed, other custom-request entries kept', () => {
  assert.doesNotMatch(listingPage, /مش لاقي قطعتك؟ اطلب خدمة البحث عن قطعتك/);
  assert.match(listingPage, /sidebar-custom-request-card/);
  assert.match(listingPage, /listings-custom-request-banner/);
});

test('listing grid/section nesting is balanced (no stray closing div)', () => {
  // Regression: an extra </div> after the header banners closed
  // #listing-main-grid early, pushing the results section out of the
  // sidebar grid (full-width cards, huge gaps).
  const gridStart = listingPage.indexOf('<div id="listing-main-grid"');
  const gridEnd = listingPage.indexOf('</main>');
  assert.ok(gridStart > -1 && gridEnd > gridStart);
  const slice = listingPage.slice(gridStart, gridEnd)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/g, '');
  const voidTags = new Set(['meta', 'link', 'input', 'br', 'hr', 'img', 'source', 'col', 'wbr']);
  const stack = [];
  for (const match of slice.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/?)>/g)) {
    const [, closing, tag, selfClosing] = match;
    const name = tag.toLowerCase();
    if (voidTags.has(name) || selfClosing) continue;
    if (!closing) { stack.push(name); continue; }
    assert.equal(stack.pop(), name, `mismatched closing </${name}> in listing grid`);
  }
  assert.deepEqual(stack, [], 'listing grid markup must be balanced');
  const sectionAt = slice.indexOf('id="listings-section"');
  const cardsAt = slice.indexOf('id="listings-container"');
  assert.ok(sectionAt > -1 && cardsAt > sectionAt, 'cards stay inside the results section');
});

test('compact header: chips, sort and page-size in one tight row', () => {
  assert.match(listingPage, /id="listing-header" class="flex flex-wrap items-center gap-2"/);
  assert.match(listingPage, /id="listings-section" class="lg:col-span-9 space-y-2 /);
  const header = listingPage.slice(listingPage.indexOf('id="listing-header"'), listingPage.indexOf('id="mobile-location-banner-slot"'));
  assert.match(header, /listing-quick-chips/);
  assert.match(header, /listings-page-size-header/);
  assert.match(header, /top-filter-sort/);
});

test('desktop filters sidebar supports hide/collapse and expand toggle', () => {
  assert.match(listingPage, /#listing-main-grid\.is-sidebar-collapsed/);
  const collapseBtnMatch = listingPage.match(/<button id="desktop-sidebar-collapse-btn"[\s\S]*?<\/button>/);
  assert.ok(collapseBtnMatch, 'desktop-sidebar-collapse-btn exists');
  assert.doesNotMatch(collapseBtnMatch[0], /إخفاء<\/span>|data-sidebar-collapse-label/);
  assert.match(listingPage, /<h3[^>]*>العربية<\/h3>\s*<button[^>]*data-clear-all-filters[^>]*>مسح الكل<\/button>/);
  assert.match(listingPage, /id="desktop-sidebar-expand-btn"/);
  assert.match(listingPage, /id="desktop-filter-badge"/);
});

test('every local ES module imported by /listing_page and /supabase-client.js returns HTTP 200', async t => {
  const { app } = await import('../server.js');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const visited = new Set();

  async function checkModule(url) {
    if (visited.has(url)) return;
    visited.add(url);
    const res = await fetch(url);
    assert.equal(res.status, 200, `expected HTTP 200 for ${url}`);
    const source = await res.text();
    for (const re of [
      /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]((?:\.{1,2}|\/)[^'"]+\.(?:js|mjs))['"]/g,
      /import\s*\(\s*['"]((?:\.{1,2}|\/)[^'"]+\.(?:js|mjs))['"]\s*\)/g
    ]) {
      for (const m of source.matchAll(re)) {
        const nextUrl = new URL(m[1], url).toString();
        if (nextUrl.startsWith(base)) await checkModule(nextUrl);
      }
    }
  }

  for (const match of listingPage.matchAll(/<script[^>]+src=['"]([^'"]+)['"]/gi)) {
    const nextUrl = new URL(match[1], `${base}/listing_page`).toString();
    if (nextUrl.startsWith(base)) await checkModule(nextUrl);
  }
  for (const block of listingPage.matchAll(/<script\b[^>]*type=['"]module['"][^>]*>([\s\S]*?)<\/script>/gi)) {
    for (const re of [
      /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]((?:\.{1,2}|\/)[^'"]+\.(?:js|mjs))['"]/g,
      /import\s*\(\s*['"]((?:\.{1,2}|\/)[^'"]+\.(?:js|mjs))['"]\s*\)/g
    ]) {
      for (const m of block[1].matchAll(re)) {
        const nextUrl = new URL(m[1], `${base}/listing_page`).toString();
        if (nextUrl.startsWith(base)) await checkModule(nextUrl);
      }
    }
  }
  assert.ok(visited.has(`${base}/src/features/seller/bulk-photo-listing.js`), 'bulk-photo-listing.js must be crawled');
  assert.ok(visited.has(`${base}/src/features/listings/listing-data.js`), 'listing-data.js must be crawled');
});

