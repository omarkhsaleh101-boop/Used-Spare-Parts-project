import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('product listing screen displays "طلب شراء" instead of "تفاصيل القطعة" for product action', async () => {
  const [pageHtml, productCardJs] = await Promise.all([
    readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/lib/product-card.js', import.meta.url), 'utf8')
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
    codeHtml.includes('w-16 h-16 shrink-0 rounded-[10px] bg-[#F8FAFC]'),
    'listing_page/code.html renders crisp 64x64 rounded square thumbnail containers'
  );
  assert.ok(
    !codeHtml.includes('OEM: ${escapeHtml(item.partNumber'),
    'listing_page/code.html does not render OEM number inside listing card details'
  );
  assert.ok(
    codeHtml.includes('bg-[#F1F5F9] text-[#0F172A] border border-[#CBD5E1] rounded-[8px]')
      && codeHtml.includes('hover:bg-[#0F172A] hover:text-white'),
    'listing_page/code.html uses calm secondary CTA button that transitions to dark on hover'
  );
  assert.ok(
    pageHtml.includes('/app.css?v=20261202-rowredesign1'),
    'listing_page/code.html references the cache-busted compiled stylesheet'
  );
});

test('seller profile, dummy catalog, and seller dashboard enforce compact horizontal rows without inspection boilerplate', async () => {
  const [sellerProfileHtml, sellerDashboardHtml, dummyCatalogJs, productInfoHtml] = await Promise.all([
    readFile(new URL('../seller_profile/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/lib/dummy-catalog.js', import.meta.url), 'utf8'),
    readFile(new URL('../product_info_page/code.html', import.meta.url), 'utf8')
  ]);

  assert.ok(
    !sellerProfileHtml.includes('item.fitmentEvidence'),
    'seller_profile/code.html does not render fitmentEvidence text on listing cards'
  );
  assert.ok(
    !dummyCatalogJs.includes('مفحوص على جهاز الاختبار الفني قبل التسليم'),
    'src/lib/dummy-catalog.js does not contain the removed technical inspection text'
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


