import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('product listing screen displays "طلب شراء" instead of "تفاصيل القطعة" for product action', async () => {
  const [pageHtml, productCardJs] = await Promise.all([
    Promise.all([readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n')),
    readFile(new URL('../src/features/listings/product-card.js', import.meta.url), 'utf8')
  ]);
  const codeHtml = `${pageHtml}\n${productCardJs}`;

  assert.ok(
    codeHtml.includes('طلب شراء'),
    'listing_page/code.html + shared product-card.js contains "طلب شراء"'
  );
  assert.ok(
    !codeHtml.includes('تفاصيل القطعة'),
    'listing_page/code.html does not contain "تفاصيل القطعة"'
  );
  assert.ok(
    !codeHtml.includes('تواصل عبر واتساب'),
    'listing_page/code.html hides WhatsApp CTA on marketplace listing cards'
  );
  assert.ok(
    !codeHtml.includes('item.fitmentEvidence'),
    'listing_page/code.html does not render fitmentEvidence text on listing cards'
  );
  assert.ok(
    codeHtml.includes('lg:grid-cols-[minmax(0,52fr)_minmax(0,24fr)_minmax(196px,24fr)]'),
    'listing_page/code.html uses a resilient 3-column RTL grid (52fr / 24fr / 24fr)'
  );
  assert.ok(
    codeHtml.includes('w-[112px] aspect-[4/3] sm:w-[140px]'),
    'listing cards render large 112-140px 4:3 photo containers'
  );
  assert.ok(
    !codeHtml.includes('OEM: ${escapeHtml(item.partNumber'),
    'listing_page/code.html does not render OEM number inside listing card details'
  );
  assert.ok(
    codeHtml.includes('data-order-cta data-cta-primary')
      && codeHtml.includes('bg-black text-white border border-black'),
    'order request طلب شراء is the black primary CTA on listing cards'
  );
  assert.ok(
    codeHtml.includes('data-add-to-cart data-cta-secondary')
      && codeHtml.includes('bg-white text-[#0F172A]'),
    'add to cart ضيف للسلة is a secondary outline CTA on listing cards'
  );
  assert.match(
    pageHtml,
    /\/app\.css"/i,
    'listing_page/code.html references the compiled stylesheet at its canonical URL'
  );
});

test('seller profile, dummy catalog, and seller dashboard enforce compact horizontal rows without inspection boilerplate', async () => {
  const [sellerProfileHtml, sellerDashboardHtml, dummyCatalogJs, productInfoHtml] = await Promise.all([
    readFile(new URL('../seller_profile/code.html', import.meta.url), 'utf8'),
    Promise.all([
      readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/dashboard/inventory-table.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n')),
    readFile(new URL('../src/features/listings/dummy-catalog.js', import.meta.url), 'utf8'),
    Promise.all([readFile(new URL('../product_info_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/product-info.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n'))
  ]);

  assert.ok(
    !sellerProfileHtml.includes('item.fitmentEvidence'),
    'seller_profile/code.html does not render fitmentEvidence text on listing cards'
  );
  assert.ok(
    !dummyCatalogJs.includes('مفحوص على جهاز الاختبار الفني قبل التسليم'),
    'src/features/listings/dummy-catalog.js does not contain the removed technical inspection text'
  );
  assert.ok(
    sellerDashboardHtml.includes('formatCompactWarrantyLabel'),
    'seller_dashboard/code.html uses compact warranty labels for single-line inventory rows'
  );
  assert.ok(
    productInfoHtml.includes('id="detail-whatsapp-btn"') && productInfoHtml.includes('id="detail-tel-btn"'),
    'product_info_page/code.html keeps WhatsApp and phone seller contact actions inside the order page'
  );
});


