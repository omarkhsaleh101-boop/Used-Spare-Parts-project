import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildListingThumbnailUrl,
  buildProductCardViewModel,
  formatConciseWarrantyLabel,
  renderMarketplaceProductCard
} from '../src/features/listings/product-card.js';

const SELLER_ID = '11111111-1111-4111-8111-111111111111';
const CLOUDINARY_1 = 'https://res.cloudinary.com/demo/image/upload/v1717/parts/dynamo-1.jpg';
const CLOUDINARY_2 = 'https://res.cloudinary.com/demo/image/upload/v1717/parts/dynamo-2.jpg';
const SUPABASE_PHOTO = 'https://abc.supabase.co/storage/v1/object/public/listing-photos/dynamo.jpg';

const baseItem = {
  id: 'listing-1',
  partName: 'دينامو النترا',
  make: 'hyundai',
  model: 'elantra',
  year: '2018',
  price: 2500,
  sellerId: SELLER_ID,
  sellerName: 'تاجر الأصلي',
  photoUrls: [CLOUDINARY_1]
};

test('buildListingThumbnailUrl resizes Cloudinary and Supabase photos, leaves others alone', () => {
  assert.equal(
    buildListingThumbnailUrl(CLOUDINARY_1, 224),
    'https://res.cloudinary.com/demo/image/upload/w_224,h_168,c_fill,f_auto,q_auto/v1717/parts/dynamo-1.jpg'
  );
  assert.equal(
    buildListingThumbnailUrl(CLOUDINARY_1, 280),
    'https://res.cloudinary.com/demo/image/upload/w_280,h_210,c_fill,f_auto,q_auto/v1717/parts/dynamo-1.jpg'
  );
  // An existing transform segment is replaced, not stacked.
  assert.equal(
    buildListingThumbnailUrl('https://res.cloudinary.com/demo/image/upload/w_800,h_600,c_crop/v1/a.jpg', 224),
    'https://res.cloudinary.com/demo/image/upload/w_224,h_168,c_fill,f_auto,q_auto/v1/a.jpg'
  );
  assert.equal(
    buildListingThumbnailUrl(SUPABASE_PHOTO, 224),
    'https://abc.supabase.co/storage/v1/render/image/public/listing-photos/dynamo.jpg?width=224&height=168&resize=cover'
  );
  // Existing unrelated query params survive; stale resize params do not.
  assert.equal(
    buildListingThumbnailUrl(`${SUPABASE_PHOTO}?token=abc&width=999`, 280),
    'https://abc.supabase.co/storage/v1/render/image/public/listing-photos/dynamo.jpg?token=abc&width=280&height=210&resize=cover'
  );
  assert.equal(buildListingThumbnailUrl('https://example.com/a.jpg', 224), 'https://example.com/a.jpg');
  assert.equal(buildListingThumbnailUrl('/assets/part-placeholders/alternator.svg', 224), '/assets/part-placeholders/alternator.svg');
  assert.equal(buildListingThumbnailUrl('data:image/png;base64,AAAA', 224), 'data:image/png;base64,AAAA');
  assert.equal(buildListingThumbnailUrl('', 224), '');
  assert.equal(buildListingThumbnailUrl(CLOUDINARY_1, 0), CLOUDINARY_1);
});

test('full card photo is 112px/140px 4:3 with resized srcset and dimensions', () => {
  const html = renderMarketplaceProductCard(baseItem);
  assert.match(html, /w-\[112px\] aspect-\[4\/3\] sm:w-\[140px\]/);
  assert.match(html, /width="112" height="84"/);
  assert.match(html, /src="https:\/\/res\.cloudinary\.com\/demo\/image\/upload\/w_224,h_168,c_fill,f_auto,q_auto\/v1717\/parts\/dynamo-1\.jpg"/);
  assert.match(html, /srcset="[^"]*w_224,h_168[^"]* 224w, [^"]*w_280,h_210[^"]* 280w"/);
  assert.match(html, /sizes="\(min-width: 640px\) 140px, 112px"/);
  // Single real photo: no photo-count badge.
  assert.doesNotMatch(html, /data-photo-count-badge/);
  assert.doesNotMatch(html, /data-illustrative-image-label/);
});

test('photo count badge only for multiple real photos; placeholder is muted and labelled', () => {
  const multi = renderMarketplaceProductCard({ ...baseItem, photoUrls: [CLOUDINARY_1, CLOUDINARY_2] });
  assert.match(multi, /data-photo-count-badge data-photo-count="2"/);

  const placeholder = renderMarketplaceProductCard({ ...baseItem, photoUrls: [] });
  assert.match(placeholder, /data-placeholder-card="true"/);
  assert.match(placeholder, /data-illustrative-image-label[^>]*>صورة توضيحية</);
  assert.match(placeholder, /opacity-60 grayscale/);
  assert.doesNotMatch(placeholder, /data-photo-count-badge/);

  const placeholderEn = renderMarketplaceProductCard({ ...baseItem, photoUrls: [] }, { lang: 'en' });
  assert.match(placeholderEn, /Illustrative image/);

  // Legacy placeholder URLs never count as photos either.
  const legacy = renderMarketplaceProductCard({
    ...baseItem,
    photoUrls: ['https://placehold.co/200x200', 'https://placehold.co/300x300']
  });
  assert.match(legacy, /data-illustrative-image-label/);
  assert.doesNotMatch(legacy, /data-photo-count-badge/);
});

test('whole full card is tappable via stretched link without nested links', () => {
  const html = renderMarketplaceProductCard(baseItem);
  assert.match(html, /<article class="relative /);
  assert.match(html, /data-product-link[^>]*><span class="absolute inset-0 z-\[1\]" aria-hidden="true"><\/span>دينامو النترا<\/a>/);
  // Seller link and CTA sit above the overlay.
  assert.match(html, new RegExp(`href="/seller_profile\\?id=${SELLER_ID}" class="relative z-10`));
  assert.match(html, /data-order-cta data-cta-primary class="relative z-10[^"]*bg-black[^"]*"[^>]*>[\s\S]*?طلب شراء/);
  // The thumbnail itself is not a link any more (no nested/interleaved anchors).
  assert.doesNotMatch(html, /<a href="\/product_info_page\?id=listing-1" class="w-\[112px\]/);
  const anchors = html.match(/<a\b[^>]*>/g) || [];
  assert.ok(anchors.every((a) => !a.includes('aspect-[4/3]')));
});

test('honest data: no invented location or warranty, exact contact-for-price label', () => {
  const bare = renderMarketplaceProductCard({ ...baseItem, price: null });
  assert.doesNotMatch(bare, /القاهرة الكبرى/);
  assert.doesNotMatch(bare, /data-warranty-badge/);
  assert.match(bare, /data-contact-for-price[^>]*min-w-0[^>]*>السعر عند التواصل</);
  assert.doesNotMatch(bare, /data-contact-for-price[^>]*whitespace-nowrap/);

  const bareEn = renderMarketplaceProductCard({ ...baseItem, price: null }, { lang: 'en' });
  assert.doesNotMatch(bareEn, /Greater Cairo/);
  assert.doesNotMatch(bareEn, /data-warranty-badge/);
  assert.match(bareEn, />Contact for price</);

  for (const warrantyDays of [null, undefined, 0, -3, '', 'abc', Number.NaN]) {
    const html = renderMarketplaceProductCard({ ...baseItem, warrantyDays });
    assert.doesNotMatch(html, /data-warranty-badge/, String(warrantyDays));
    assert.equal(formatConciseWarrantyLabel(warrantyDays), '', String(warrantyDays));
  }
  const warranted = renderMarketplaceProductCard({ ...baseItem, warrantyDays: 14 });
  assert.match(warranted, /data-warranty-badge[^>]*>.*ضمان 14 يوم/s);
  assert.equal(formatConciseWarrantyLabel(7, 'en'), '7-day warranty');

  const located = renderMarketplaceProductCard({ ...baseItem, sellerLocation: 'القاهرة، مدينة نصر' });
  assert.match(located, /القاهرة • مدينة نصر/);
});

test('stock, reserved and last-verified only from tracked, known data', () => {
  const tracked = renderMarketplaceProductCard({
    ...baseItem,
    trackInventory: true,
    quantity: 5,
    reservedQuantity: 2,
    lastVerifiedDate: '2026-12-01'
  });
  assert.match(tracked, /data-stock-label[^>]*>متاح: 3</);
  assert.match(tracked, /data-reserved-label[^>]*>محجوز منه 2</);
  assert.match(tracked, /data-last-verified-label[\s\S]*?آخر تأكيد للتوفر: /);

  const trackedEn = renderMarketplaceProductCard({
    ...baseItem,
    trackInventory: true,
    quantity: 5,
    reservedQuantity: 2,
    lastVerifiedDate: '2026-12-01'
  }, { lang: 'en' });
  assert.match(trackedEn, />Available: 3</);
  assert.match(trackedEn, />2 reserved</);
  assert.match(trackedEn, /Availability last confirmed: 1 Dec 2026/);

  // Untracked inventory: quantity/reserved say nothing on the card.
  const untracked = renderMarketplaceProductCard({
    ...baseItem, trackInventory: false, quantity: 5, reservedQuantity: 2
  });
  assert.doesNotMatch(untracked, /data-stock-label|data-reserved-label/);

  // Tracked but unknown quantity, and a garbage verification date: hidden.
  const unknown = renderMarketplaceProductCard({
    ...baseItem, trackInventory: true, lastVerifiedDate: 'not-a-date'
  });
  assert.doesNotMatch(unknown, /data-stock-label|data-reserved-label|data-last-verified-label/);

  // Reserved-only knowledge still shows the reserved note.
  const reservedOnly = renderMarketplaceProductCard({
    ...baseItem, trackInventory: true, reservedQuantity: 1
  });
  assert.match(reservedOnly, /محجوز منه 1/);
  assert.doesNotMatch(reservedOnly, /data-stock-label/);
});

test('seller rating only with a real summary behind it', () => {
  const rated = renderMarketplaceProductCard({
    ...baseItem, sellerRatingSummary: { average: 4.8, count: 12 }
  });
  assert.match(rated, /data-seller-rating/);
  assert.match(rated, />4\.8 \(12\)</);

  const ratedAlt = renderMarketplaceProductCard({
    ...baseItem, ratingSummary: { average: 5, count: 1 }
  });
  assert.match(ratedAlt, />5\.0 \(1\)</);

  for (const sellerRatingSummary of [
    null, undefined, {}, { average: 0, count: 0 }, { average: 4.8, count: 0 },
    { average: 0, count: 9 }, { average: 'x', count: 3 }
  ]) {
    const html = renderMarketplaceProductCard({ ...baseItem, sellerRatingSummary });
    assert.doesNotMatch(html, /data-seller-rating/, JSON.stringify(sellerRatingSummary));
  }
});

test('favourite/share/compare hooks with pressed state, 44px targets and escaping', () => {
  const html = renderMarketplaceProductCard(
    { ...baseItem, partName: 'دينامو <script>alert(1)</script>' },
    { isFavourite: true, isCompared: false, shareUrl: 'https://souq.example/product_info_page?id=listing-1' }
  );
  assert.match(html, /<button type="button" data-favourite-toggle data-id="listing-1" aria-pressed="true"/);
  assert.match(html, /<button type="button" data-compare-toggle data-id="listing-1" aria-pressed="false"/);
  // Favourite and Share are compact icon-only buttons; Compare keeps its short label.
  const favBtnHtml = /<button[^>]*data-favourite-toggle[^>]*>[\s\S]*?<\/button>/.exec(html)?.[0] || '';
  const shareLinkHtml = /<a[^>]*data-share-listing[^>]*>[\s\S]*?<\/a>/.exec(html)?.[0] || '';
  assert.doesNotMatch(favBtnHtml, />المفضلة</);
  assert.doesNotMatch(shareLinkHtml, />مشاركة</);
  assert.match(html, /المفضلة/);
  assert.match(html, /مقارنة/);
  assert.doesNotMatch(html, /<script>alert/);

  const share = /<a data-share-listing data-id="listing-1" href="([^"]+)" target="_blank" rel="noopener noreferrer"/.exec(html);
  assert.ok(share, 'share link present');
  const shareHref = share[1].replace(/&amp;/g, '&');
  assert.ok(shareHref.startsWith('https://wa.me/?text='));
  const shareText = decodeURIComponent(shareHref.slice('https://wa.me/?text='.length));
  assert.ok(shareText.includes('https://souq.example/product_info_page?id=listing-1'));

  // Every hook is a >=44px target above the stretched-link overlay.
  for (const hook of ['data-favourite-toggle', 'data-share-listing', 'data-compare-toggle']) {
    const tag = new RegExp(`<[^>]*${hook}[^>]*>`).exec(html)[0];
    assert.match(tag, /relative z-10/, hook);
    assert.match(tag, /min-h-\[44px\]/, hook);
    assert.match(tag, /min-w-\[44px\]/, hook);
  }

  // Without shareUrl the relative product href is shared; English aria-labels and Compare label render.
  const en = renderMarketplaceProductCard(baseItem, { lang: 'en' });
  assert.match(en, /aria-pressed="false" aria-label="Add to favourites"/);
  assert.match(en, /data-share-listing[^>]*aria-label="Share on WhatsApp"/);
  assert.doesNotMatch(en, />Favourite</);
  assert.doesNotMatch(en, />Share</);
  assert.match(en, />Compare</);
  const enShare = /data-share-listing[^>]*href="([^"]+)"/.exec(en)[1];
  assert.ok(decodeURIComponent(enShare).includes('/product_info_page?id=listing-1'));

  // showActions:false removes the hooks entirely.
  const noActions = renderMarketplaceProductCard(baseItem, { showActions: false });
  assert.doesNotMatch(noActions, /data-favourite-toggle|data-share-listing|data-compare-toggle/);
});

test('compact variant keeps a sane 72px photo, honest badges and no action hooks', () => {
  const html = renderMarketplaceProductCard(
    { ...baseItem, photoUrls: [CLOUDINARY_1, CLOUDINARY_2], price: null },
    { variant: 'compact' }
  );
  assert.match(html, /w-\[72px\] aspect-\[4\/3\]/);
  assert.match(html, /width="72" height="54"/);
  assert.match(html, /data-photo-count-badge data-photo-count="2"/);
  assert.match(html, />السعر عند التواصل</);
  assert.doesNotMatch(html, /data-warranty-badge/);
  assert.doesNotMatch(html, /data-favourite-toggle|data-share-listing|data-compare-toggle/);
  // Whole compact card remains a single anchor (no nested links).
  assert.equal((html.match(/<a\b/g) || []).length, 1);
});

test('view model exposes the honest fields for other renderers', () => {
  const vm = buildProductCardViewModel({
    ...baseItem,
    trackInventory: true,
    quantity: 4,
    reservedQuantity: 1,
    warrantyDays: null,
    sellerRatingSummary: { average: 4.5, count: 8 }
  });
  assert.equal(vm.photoCount, 1);
  assert.equal(vm.hasWarranty, false);
  assert.equal(vm.warrantyDays, null);
  assert.equal(vm.formattedSellerLocation, '');
  assert.equal(vm.availableQuantity, 3);
  assert.equal(vm.reservedQuantity, 1);
  assert.deepEqual(vm.sellerRating, { average: 4.5, count: 8 });
});
