import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarketplaceProductCard, renderBidiIsolatedText } from '../src/features/listings/product-card.js';

const base = {
  id: '11111111-1111-4111-8111-111111111111',
  partName: 'تيربو',
  make: 'Nissan', model: 'Sunny N16', year: '2015-2027',
  category: 'محرك', subcategory: 'تيربو',
  condition: 'استيراد (مستعمل أصلي) | الحالة: جيدة جداً (استعمال نظيف)',
  conditionGrade: 'good', partType: 'used',
  warrantyDays: 14, price: null,
  sellerId: '22222222-2222-4222-8222-222222222222',
  sellerName: 'تاجر', sellerIsVerified: true,
  sellerLocation: 'القاهرة، مصر القديمة - 2 Manial Street',
  _distanceKm: 10,
  sellerRatingSummary: { average: 5, count: 1 },
  lastVerifiedDate: new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10),
  photoUrls: ['https://example.com/turbo.jpg']
};

test('seller address isolates English street and distance is its own line', () => {
  const html = renderMarketplaceProductCard(base);
  assert.match(html, /data-seller-address[^>]*class="truncate"/);
  assert.match(html, /<bdi dir="ltr" style="unicode-bidi:isolate">2 Manial Street<\/bdi>/);
  assert.match(html, /data-seller-distance[^>]*>على بُعد 10 كم<\/p>/);
});

test('bidi helper escapes and isolates latin runs only', () => {
  assert.equal(renderBidiIsolatedText('القاهرة <b>'), 'القاهرة &lt;<bdi dir="ltr" style="unicode-bidi:isolate">b</bdi>&gt;');
});

test('card numerals are Western throughout incl. availability date', () => {
  const html = renderMarketplaceProductCard(base);
  assert.match(html, /5\.0 \(1\)/);
  assert.match(html, /ضمان 14 يوم/);
  assert.doesNotMatch(html, /[٠-٩]/);
  assert.match(html, /data-availability-dot/);
  assert.match(html, /منذ 3 أيام/);
});

test('condition merged, category subtle, warranty is a trust tag', () => {
  const html = renderMarketplaceProductCard(base);
  assert.equal((html.match(/data-part-condition-badge/g) || []).length, 1);
  assert.match(html, /استيراد · جيدة جداً/);
  assert.match(html, /data-main-category-badge class="inline-flex items-center text-\[12px\] font-medium text-\[#64748B\]/);
  assert.match(html, /data-warranty-badge[^>]*bg-emerald-50 border border-emerald-200/);
});

test('fitment pill dir=auto, toolbar equal heights, CTAs preserved', () => {
  const html = renderMarketplaceProductCard(base);
  assert.match(html, /data-vehicle-badge dir="auto"/);
  assert.match(html, /data-card-actions/);
  assert.equal((html.match(/h-11 min-h-\[44px\]/g) || []).length >= 3, true);
  assert.match(html, /data-cta-primary[^>]*bg-black/);
  assert.match(html, /طلب شراء/);
  assert.match(html, /ضيف للسلة/);
  assert.match(html, /السعر عند التواصل/);
});
