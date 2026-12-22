import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { PRODUCT_CATEGORIES } from '../src/shared/lib/product-categories.js';
import { PART_PLACEHOLDER_SLUGS, isValidPartPlaceholderSlug, renderPartPlaceholderSvg } from '../src/shared/server/part-placeholder-svgs.js';
import {
  getPartPlaceholderUrl,
  hasUploadedProductPhoto,
  isPartPlaceholderUrl,
  isPlaceholderOrEmptyPhotoUrl,
  prioritizeListingsWithUploadedPhotos,
  resolvePartPlaceholderSlug,
  resolveProductThumbnail
} from '../src/shared/ui/part-placeholders.js';
import { buildDummyListing } from '../src/features/listings/dummy-catalog.js';

test('resolvePartPlaceholderSlug maps Arabic & English automotive part types to dedicated silhouettes', () => {
  const cases = [
    [{ partName: 'فانوس أمامي يمين تويوتا كورولا 2020' }, 'headlight'],
    [{ subcategory: 'فانوس أمامي', category: 'فوانيس وكشافات' }, 'headlight'],
    [{ partName: 'فانوس خلفي شمال هيونداي النترا' }, 'taillight'],
    [{ partName: 'كشاف ضباب أمامي نيسان صني' }, 'foglight'],
    [{ partName: 'تيل فرامل أمامي أصلي' }, 'brake-pads'],
    [{ partName: 'دسكات فرامل مهواة' }, 'brake-disc'],
    [{ partName: 'فلتر زيت أصلي تويوتا' }, 'filter'],
    [{ partName: 'زيت الموتور 5W30 تخليقي' }, 'oil-bottle'],
    [{ partName: 'طرمبة بنزين كاملة' }, 'pump'],
    [{ partName: 'مساعدين أمامي كيا سيراتو' }, 'shock-absorber'],
    [{ partName: 'اسكترا دركسيون كهرباء' }, 'steering-rack'],
    [{ partName: 'كورة عجل رولمان بلي أمامي' }, 'wheel-bearing'],
    [{ partName: 'مراية جانبية يمين كهرباء' }, 'side-mirror'],
    [{ partName: 'إزاز قدام بربريز أصلي' }, 'windshield'],
    [{ partName: 'إكصدام أمامي فيات تيبو' }, 'bumper'],
    [{ partName: 'رادياتير مياه ألومنيوم' }, 'radiator'],
    [{ partName: 'موتور مروحة الرادياتير' }, 'cooling-fan'],
    [{ partName: 'كمبروسر تكييف أصلي' }, 'ac-compressor'],
    [{ partName: 'بطارية جافة 70 أمبير' }, 'battery'],
    [{ partName: 'دينامو شحن 120 أمبير' }, 'alternator'],
    [{ partName: 'كمبيوتر العربية ECU' }, 'ecu-sensor'],
    [{ partName: 'جير أوتوماتيك 6 سرعات' }, 'gearbox'],
    [{ partName: 'شكمان خلفي أصلي' }, 'exhaust'],
    [{ partName: 'جنط ألومنيوم 16 بوصة' }, 'wheel-tire'],
    [{ partName: 'مفتاح ريموت بصمة أصلي' }, 'car-key'],
    [{ partName: 'تيربو موتور 1.4 TSI' }, 'turbo'],
    [{ partName: 'طقم بوجيهات ليزر' }, 'spark-plug'],
    [{ partName: 'طقم كاتينة بالشداد' }, 'timing-belt'],
    [{ partName: 'Front Headlight LED OEM' }, 'headlight'],
    [{ partName: 'Unknown mystery widget' }, 'generic-part']
  ];

  for (const [input, expectedSlug] of cases) {
    const actual = resolvePartPlaceholderSlug(input);
    assert.equal(actual, expectedSlug, `Expected ${JSON.stringify(input)} -> ${expectedSlug}, got ${actual}`);
    assert.equal(isValidPartPlaceholderSlug(actual), true);
  }
});

test('every canonical category and subcategory in PRODUCT_CATEGORIES resolves to a dedicated non-generic placeholder', () => {
  for (const [category, subcategories] of Object.entries(PRODUCT_CATEGORIES)) {
    const catSlug = resolvePartPlaceholderSlug({ category });
    assert.notEqual(catSlug, 'generic-part', `Category "${category}" should not fall back to generic-part`);
    assert.equal(isValidPartPlaceholderSlug(catSlug), true);

    for (const subcategory of subcategories) {
      const subSlug = resolvePartPlaceholderSlug({ category, subcategory });
      assert.notEqual(subSlug, 'generic-part', `Subcategory "${category} > ${subcategory}" should map cleanly`);
      assert.equal(isValidPartPlaceholderSlug(subSlug), true);
    }
  }
});

test('resolveProductThumbnail preserves real uploaded images and replaces missing or legacy placeholder URLs', () => {
  const realUrl = 'https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/listing-photos/part.webp';
  assert.equal(
    resolveProductThumbnail({ partName: 'فانوس أمامي', photoUrls: [realUrl] }),
    realUrl
  );

  assert.equal(
    resolveProductThumbnail({ partName: 'فانوس أمامي', photoUrls: [] }),
    '/assets/part-placeholders/headlight.svg'
  );

  assert.equal(
    resolveProductThumbnail({
      part_name: 'تيل فرامل أمامي',
      photo_urls: ['https://placehold.co/600x400/0f172a/f8fafc?text=TOY-COR']
    }),
    '/assets/part-placeholders/brake-pads.svg'
  );

  assert.equal(isPlaceholderOrEmptyPhotoUrl(''), true);
  assert.equal(isPlaceholderOrEmptyPhotoUrl('https://placehold.co/600x400/111/fff?text=ABC'), true);
  assert.equal(isPlaceholderOrEmptyPhotoUrl(realUrl), false);
  assert.equal(isPartPlaceholderUrl(getPartPlaceholderUrl({ partName: 'فانوس أمامي' })), true);

  const dummyHeadlight = buildDummyListing({ makeSlug: 'toyota', modelSlug: 'corolla_e170', year: '2020', catIdx: 7, subIdx: 0 });
  assert.equal(dummyHeadlight.photoUrls[0], '/assets/part-placeholders/headlight.svg');
});

test('server serves monochrome greyed-out part placeholder SVGs and rejects unknown slugs', async () => {
  const app = createApp({
    logger: { log() {}, warn() {}, error() {} }
  });
  const server = await new Promise(resolve => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // Client resolver module served cleanly
    const modRes = await fetch(`${baseUrl}/src/shared/ui/part-placeholders.js`);
    assert.equal(modRes.status, 200);

    // Every allowlisted part placeholder SVG returns 200 image/svg+xml
    for (const slug of PART_PLACEHOLDER_SLUGS) {
      const svg = renderPartPlaceholderSvg(slug);
      assert.match(svg, /^<\?xml[\s\S]*<svg[\s\S]*viewBox="0 0 400 300"[\s\S]*<\/svg>\s*$/);
      assert.match(svg, /#F3F4F6/); // Minimal neutral greyed-out backdrop
    }

    const headlightRes = await fetch(`${baseUrl}/assets/part-placeholders/headlight.svg`);
    assert.equal(headlightRes.status, 200);
    assert.match(headlightRes.headers.get('content-type') || '', /image\/svg\+xml/i);
    const headlightSvg = await headlightRes.text();
    assert.match(headlightSvg, /<svg[^>]+viewBox="0 0 400 300"/);

    // Unknown slug safely rejected with 404
    const missingRes = await fetch(`${baseUrl}/assets/part-placeholders/not-a-real-part.svg`);
    assert.equal(missingRes.status, 404);
  } finally {
    server.close();
  }
});

test('prioritizeListingsWithUploadedPhotos puts real uploaded images first while preserving relative order', () => {
  const real1 = { id: 'real-1', partName: 'جنزير كاتينة', photoUrls: ['https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/listing-photos/a.jpg'] };
  const real2 = { id: 'real-2', partName: 'فانوس أمامي', photo_urls: ['https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/listing-photos/b.webp'] };
  const empty = { id: 'empty-1', partName: 'دينامو', photoUrls: [] };
  const placehold = { id: 'placehold-1', partName: 'مقصات', photoUrls: ['https://placehold.co/600x400/0f172a/f8fafc?text=NIS-SUN'] };
  const svgDummy = buildDummyListing({ makeSlug: 'nissan', modelSlug: 'sunny_n16', year: '2017', catIdx: 0, subIdx: 1 });

  assert.equal(hasUploadedProductPhoto(real1), true);
  assert.equal(hasUploadedProductPhoto(real2), true);
  assert.equal(hasUploadedProductPhoto(empty), false);
  assert.equal(hasUploadedProductPhoto(placehold), false);
  assert.equal(hasUploadedProductPhoto(svgDummy), false);

  const input = [empty, placehold, real1, svgDummy, real2];
  const prioritized = prioritizeListingsWithUploadedPhotos(input);

  assert.deepEqual(
    prioritized.map(item => item.id),
    ['real-1', 'real-2', 'empty-1', 'placehold-1', svgDummy.id]
  );
  // Original array must not be mutated
  assert.deepEqual(
    input.map(item => item.id),
    ['empty-1', 'placehold-1', 'real-1', svgDummy.id, 'real-2']
  );
});

