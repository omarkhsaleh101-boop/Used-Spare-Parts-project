import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const listingData = readFileSync(new URL('../src/lib/listing-data.js', import.meta.url), 'utf8');
const listingPage = readFileSync(new URL('../listing_page/code.html', import.meta.url), 'utf8');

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

test('top campaign banner removed, other custom-request entries kept', () => {
  assert.doesNotMatch(listingPage, /مش لاقي قطعتك؟ اطلب خدمة البحث عن قطعتك/);
  assert.match(listingPage, /sidebar-custom-request-card/);
  assert.match(listingPage, /listings-custom-request-banner/);
});

test('compact header: chips, sort and page-size in one tight row', () => {
  assert.match(listingPage, /id="listing-header" class="flex flex-wrap items-center gap-2"/);
  assert.match(listingPage, /id="listings-section" class="lg:col-span-9 space-y-2 /);
  const header = listingPage.slice(listingPage.indexOf('id="listing-header"'), listingPage.indexOf('id="mobile-location-banner-slot"'));
  assert.match(header, /listing-quick-chips/);
  assert.match(header, /listings-page-size-header/);
  assert.match(header, /top-filter-sort/);
});
