import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CUSTOM_REQUEST_LIMITS,
  normalizeWhatsappPhone,
  validateCustomRequestInput,
  buildCustomRequestPayload
} from '../custom-requests.js';
import {
  formatOemCode,
  buildWhatsAppChatUrl,
  selectAlternativeOffers,
  buildAlternativeOfferCardData
} from '../product-detail-helpers.js';

const ROOT = process.cwd();

async function readText(relPath) {
  return fs.readFile(path.join(ROOT, relPath), 'utf8');
}

// ---------- B-02: Custom Request Pure Validation & Payload Builder ----------

test('B-02: normalizeWhatsappPhone normalizes Egyptian, Arabic-Indic, and international formats and rejects invalid input', () => {
  assert.equal(normalizeWhatsappPhone('01012345678'), '+201012345678');
  assert.equal(normalizeWhatsappPhone('010-1234-5678'), '+201012345678');
  assert.equal(normalizeWhatsappPhone('+20 112 345 6789'), '+201123456789');
  assert.equal(normalizeWhatsappPhone('+2001012345678'), '+201012345678');
  assert.equal(normalizeWhatsappPhone('00201223456789'), '+201223456789');
  assert.equal(normalizeWhatsappPhone('٠١٥١٢٣٤٥٦٧٨'), '+201512345678');
  assert.equal(normalizeWhatsappPhone('123'), '');
  assert.equal(normalizeWhatsappPhone('not-a-phone'), '');
  assert.equal(normalizeWhatsappPhone(''), '');
});

test('B-02: validateCustomRequestInput enforces required fields and blueprint length bounds', () => {
  const empty = validateCustomRequestInput({});
  assert.equal(empty.valid, false);
  assert.ok(empty.fieldErrors.carDetails);
  assert.ok(empty.fieldErrors.partDescription);
  assert.ok(empty.fieldErrors.whatsappPhone);

  const tooLong = validateCustomRequestInput({
    carDetails: 'x'.repeat(CUSTOM_REQUEST_LIMITS.carDetailsMax + 1),
    vin: 'v'.repeat(CUSTOM_REQUEST_LIMITS.vinMax + 1),
    partDescription: 'p'.repeat(CUSTOM_REQUEST_LIMITS.partDescriptionMax + 1),
    requesterName: 'n'.repeat(CUSTOM_REQUEST_LIMITS.requesterNameMax + 1),
    whatsappPhone: '01012345678'
  });
  assert.equal(tooLong.valid, false);
  assert.ok(tooLong.fieldErrors.carDetails);
  assert.ok(tooLong.fieldErrors.vin);
  assert.ok(tooLong.fieldErrors.partDescription);
  assert.ok(tooLong.fieldErrors.requesterName);

  const valid = validateCustomRequestInput({
    carDetails: 'هيونداي النترا MD 2013',
    vin: 'KMHDH41E1DU123456',
    partDescription: 'محتاج كباس تكييف أصلي بحساس كهرباء بحالة ممتازة',
    requesterName: 'أحمد حسن',
    whatsappPhone: '010 1234 5678'
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.normalized.whatsappPhone, '+201012345678');
});

test('B-02: buildCustomRequestPayload produces schema-strict payloads for guests and signed-in users', () => {
  const guestPayload = buildCustomRequestPayload({
    carDetails: 'تويوتا كورولا 2017',
    vin: '',
    partDescription: 'اسكترا دركسيون كهرباء أصلية',
    requesterName: '',
    whatsappPhone: '01012345678'
  }, null);

  assert.deepEqual(guestPayload, {
    carDetails: 'تويوتا كورولا 2017',
    partDescription: 'اسكترا دركسيون كهرباء أصلية',
    whatsappPhone: '+201012345678',
    status: 'pending',
    source: 'home_page'
  });
  assert.equal('userId' in guestPayload, false);
  assert.equal('vin' in guestPayload, false);

  const authPayload = buildCustomRequestPayload({
    carDetails: 'تويوتا كورولا 2017',
    vin: 'JTDBU4EE9B9123456',
    partDescription: 'اسكترا دركسيون كهرباء أصلية',
    whatsappPhone: '01122334455'
  }, { uid: 'buyer_uid_123', isAnonymous: false, displayName: 'محمود علي' });

  assert.equal(authPayload.userId, 'buyer_uid_123');
  assert.equal(authPayload.requesterName, 'محمود علي');
  assert.equal(authPayload.vin, 'JTDBU4EE9B9123456');
  assert.equal(authPayload.status, 'pending');

  const anonPayload = buildCustomRequestPayload({
    carDetails: 'نيسان صني 2019',
    partDescription: 'مروحة ريداتير كاملة بالفيشة',
    whatsappPhone: '01223344556'
  }, { uid: 'anon_123', isAnonymous: true });
  assert.equal('userId' in anonPayload, false);
});

// ---------- B-04: OEM Formatting & Alternative Offers Helpers ----------

test('B-04: formatOemCode trims, strips duplicate hashes, and preserves exact LTR OEM code order', () => {
  assert.equal(formatOemCode('45510-02200'), '#45510-02200');
  assert.equal(formatOemCode('#45510-02200'), '#45510-02200');
  assert.equal(formatOemCode('  ##A0032305011  '), '#A0032305011');
  assert.equal(formatOemCode('', { fallback: 'OEM' }), '#OEM');
  assert.equal(formatOemCode('45510-02200', { prefixHash: false }), '45510-02200');
});

test('B-04: buildWhatsAppChatUrl produces valid wa.me links or null when phone is missing/invalid', () => {
  const url = buildWhatsAppChatUrl('01029988770', 'مرحباً');
  assert.match(url, /^https:\/\/wa\.me\/201029988770\?text=/);
  assert.equal(buildWhatsAppChatUrl('', 'مرحباً'), null);
  assert.equal(buildWhatsAppChatUrl('123', 'مرحباً'), null);
});

test('B-04: selectAlternativeOffers ranks exact OEM and vehicle matches, excludes self/unavailable/demo leaks, and returns empty array when none exist', () => {
  const current = {
    id: 'real_1',
    partName: 'اسكترا دركسيون كهرباء تويوتا كورولا',
    partNumber: '45510-02200',
    make: 'تويوتا',
    model: 'كورولا',
    category: 'عفشة ونظام التوجيه',
    status: 'approved',
    isAvailable: true
  };

  const pool = [
    current,
    {
      id: 'real_exact_oem',
      partName: 'اسكترا كورولا استيراد',
      partNumber: '45510-02200',
      make: 'تويوتا',
      model: 'كورولا',
      category: 'عفشة ونظام التوجيه',
      price: 8200,
      sellerContact: '01011112222',
      status: 'approved',
      isAvailable: true
    },
    {
      id: 'real_same_car',
      partName: 'مقص أمامي يمين كورولا',
      partNumber: '48068-02180',
      make: 'تويوتا',
      model: 'كورولا',
      category: 'عفشة ونظام التوجيه',
      price: 2100,
      sellerContact: '',
      status: 'approved',
      isAvailable: true
    },
    {
      id: 'pending_item',
      partName: 'اسكترا كورولا',
      partNumber: '45510-02200',
      make: 'تويوتا',
      model: 'كورولا',
      status: 'pending',
      isAvailable: true
    },
    {
      id: 'demo_item',
      partName: 'اسكترا كورولا ديمو',
      partNumber: '45510-02200',
      make: 'تويوتا',
      model: 'كورولا',
      status: 'approved',
      isAvailable: true,
      isDemoListing: true
    },
    {
      id: 'out_of_stock',
      partName: 'اسكترا كورولا',
      partNumber: '45510-02200',
      make: 'تويوتا',
      model: 'كورولا',
      trackInventory: true,
      quantity: 1,
      reservedQuantity: 1,
      status: 'approved',
      isAvailable: true
    },
    {
      id: 'unrelated',
      partName: 'فانوس خلفي مرسيدس',
      partNumber: 'A2049060000',
      make: 'مرسيدس',
      model: 'C180',
      category: 'صاج وبودي',
      status: 'approved',
      isAvailable: true
    }
  ];

  const offers = selectAlternativeOffers(current, pool, { maxCount: 4 });
  assert.deepEqual(offers.map(o => o.id), ['real_exact_oem', 'real_same_car']);

  const cardWithPhone = buildAlternativeOfferCardData(offers[0]);
  assert.equal(cardWithPhone.detailUrl, '/product_info_page?id=real_exact_oem');
  assert.match(cardWithPhone.chatUrl, /^https:\/\/wa\.me\/201011112222\?text=/);
  assert.equal(cardWithPhone.oemDisplay, '#45510-02200');

  const cardWithoutPhone = buildAlternativeOfferCardData(offers[1]);
  assert.equal(cardWithoutPhone.detailUrl, '/product_info_page?id=real_same_car');
  assert.equal(cardWithoutPhone.chatUrl, null);

  assert.deepEqual(selectAlternativeOffers(current, [current, pool[6]]), []);
});

// ---------- HTML, Firestore Rules & Allowlist Verification ----------

test('B-03: listing_page renders mobile search bar below breadcrumbs with RTL alignment, clear button, and submit button', async () => {
  const html = await readText('listing_page/code.html');
  const breadcrumbIdx = html.indexOf('aria-label="Breadcrumb"');
  const mobileFormIdx = html.indexOf('id="mobile-search-form"');
  const mainIdx = html.indexOf('<main');

  assert.ok(breadcrumbIdx > 0 && mobileFormIdx > breadcrumbIdx && mobileFormIdx < mainIdx,
    'mobile-search-form must appear directly below breadcrumbs and before <main>');
  assert.match(html, /id="mobile-search-form"[^>]*dir="rtl"/);
  assert.match(html, /id="mobile-search-input"/);
  assert.match(html, /id="mobile-search-clear-btn"[^>]*aria-label="مسح البحث"/);
  assert.match(html, /id="mobile-search-submit-btn"[^>]*type="submit"/);
  assert.match(html, /\.ltr-isolate\s*\{[^}]*direction:\s*ltr;[^}]*unicode-bidi:\s*isolate;/s);
});

test('B-04: product_info_page isolates OEM codes in LTR, hides alternative offers until real data loads, and has zero href="#" placeholders', async () => {
  const html = await readText('product_info_page/code.html');
  assert.match(html, /\.ltr-isolate\s*\{[^}]*direction:\s*ltr;[^}]*unicode-bidi:\s*isolate;/s);
  assert.match(html, /id="detail-part-number"[\s\S]*?<bdi dir="ltr" class="ltr-isolate font-mono tabular-nums"/);
  assert.match(html, /id="alternative-offers-section"[^>]*class="hidden\b/);
  assert.match(html, /id="alternative-offers-grid"/);
  assert.doesNotMatch(html, /الشركة الهندسية لقطع الغيار الياباني/, 'hardcoded dummy alternative offer 1 must be removed');
  assert.doesNotMatch(html, /أولاد رزق للاستيراد وتجارة السيارات/, 'hardcoded dummy alternative offer 2 must be removed');
  assert.doesNotMatch(html, /href="#"/, 'product_info_page must not contain any href="#" placeholder links');
});

test('B-02: home_page submits custom requests to Supabase without alert() and locks submit button while saving', async () => {
  const html = await readText('home_page/code.html');
  assert.doesNotMatch(html, /\b(?:window\.)?alert\s*\(/, 'home_page must never call alert()');
  assert.match(html, /import\s*\{\s*submitCustomRequest\s*\}\s*from\s*['"]\/supabase-client\.js['"]/);
  assert.match(html, /id="custom-request-car"/);
  assert.match(html, /id="custom-request-part"/);
  assert.match(html, /id="custom-request-phone"/);
  assert.match(html, /id="custom-request-submit"/);
  assert.match(html, /id="custom-request-feedback"/);
  assert.match(html, /submitBtn\.disabled\s*=\s*true/);
});

test('B-02: PostgreSQL migration strictly secures custom_requests table with RLS and explicit grants', async () => {
  const migrationSql = await readText('supabase/migrations/001_initial_schema.sql');
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.custom_requests/);
  assert.match(migrationSql, /GRANT INSERT ON TABLE public\.custom_requests TO anon;/);
  assert.match(migrationSql, /ALTER TABLE public\.custom_requests\s+ENABLE ROW LEVEL SECURITY;/);
  assert.match(migrationSql, /CREATE POLICY "custom_requests_public_insert"/);
  assert.match(migrationSql, /status\s*=\s*'pending'/);
});

test('server.js allowlists product-detail-helpers.js and custom-requests.js', async () => {
  const serverSource = await readText('server.js');
  assert.match(serverSource, /'product-detail-helpers\.js'/);
  assert.match(serverSource, /'custom-requests\.js'/);
});
