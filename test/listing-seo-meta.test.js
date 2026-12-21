import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildListingCollectionSeo,
  injectSeoMeta
} from '../src/shared/server/seo-meta.js';

const ORIGIN = 'https://souq.example.com';

test('vehicle collection: dynamic Arabic title, website type, canonical params', () => {
  const seo = buildListingCollectionSeo({
    origin: ORIGIN,
    query: new URLSearchParams('make=hyundai&model=elantra&year=2018')
  });
  assert.equal(seo.title, 'قطع غيار هيونداي إلنترا 2018 | سوق الأصلي');
  assert.equal(seo.type, 'website');
  assert.equal(seo.price, '');
  assert.equal(seo.image, `${ORIGIN}/seller-app-icon.png`);
  assert.equal(seo.canonical, `${ORIGIN}/listing_page?make=hyundai&model=elantra&year=2018`);
  assert.match(seo.description, /قارن الأسعار والصور وضمان البائع المكتوب في كل إعلان/);
});

test('canonical keeps only make/model/year/category/part, sorted, dropping the rest', () => {
  const seo = buildListingCollectionSeo({
    origin: ORIGIN,
    query: {
      year: '2018',
      q: 'دينامو رخيص',
      sort: 'price_asc',
      page: '3',
      minPrice: '100',
      maxPrice: '9000',
      seller: 'some-seller-id',
      myCar: '1',
      favourites: '1',
      governorate: 'الجيزة',
      yearFrom: '2015',
      yearTo: '2020',
      part: 'alternator',
      category: 'electrical_controls',
      model: 'elantra',
      make: 'hyundai'
    }
  });
  assert.equal(
    seo.canonical,
    `${ORIGIN}/listing_page?category=electrical_controls&make=hyundai&model=elantra&part=alternator&year=2018`
  );
});

test('canonical normalizes Arabic make/model and taxonomy names to slugs/ids', () => {
  const seo = buildListingCollectionSeo({
    origin: ORIGIN,
    query: 'make=هيونداي&model=النترا&category=كهرباء وكنترولات&part=دينامو'
  });
  assert.equal(
    seo.canonical,
    `${ORIGIN}/listing_page?category=electrical_controls&make=hyundai&model=elantra&part=alternator`
  );
  assert.match(seo.title, /^دينامو هيونداي إلنترا/);
});

test('part and category labels headline the title; governorate only when filtered', () => {
  const part = buildListingCollectionSeo({
    origin: ORIGIN,
    query: { part: 'alternator', make: 'hyundai', model: 'elantra', year: '2018' }
  });
  assert.equal(part.title, 'دينامو هيونداي إلنترا 2018 | سوق الأصلي');

  const category = buildListingCollectionSeo({
    origin: ORIGIN,
    query: { category: 'brakes', governorate: 'الجيزة' }
  });
  assert.match(category.title, /قطع غيار فرامل في الجيزة/);
  // Governorate is a display filter, not an indexable canonical param.
  assert.equal(category.canonical, `${ORIGIN}/listing_page?category=brakes`);
});

test('year range and free-text search shape the title but never the canonical', () => {
  const range = buildListingCollectionSeo({
    origin: ORIGIN,
    query: { make: 'kia', model: 'cerato', yearFrom: '2015', yearTo: '2020' }
  });
  assert.match(range.title, /من 2015 لـ2020/);
  assert.equal(range.canonical, `${ORIGIN}/listing_page?make=kia&model=cerato`);

  const search = buildListingCollectionSeo({ origin: ORIGIN, query: { q: 'دينامو' } });
  assert.match(search.title, /قطع غيار دينامو/);
  assert.equal(search.canonical, `${ORIGIN}/listing_page`);
});

test('empty/invalid filters fall back to honest generic collection copy', () => {
  for (const query of [undefined, {}, new URLSearchParams('make=all&year=1800&sort=new')]) {
    const seo = buildListingCollectionSeo({ origin: ORIGIN, query });
    assert.equal(seo.title, 'قطع غيار سيارات أصلية | سوق الأصلي');
    assert.equal(seo.canonical, `${ORIGIN}/listing_page`);
    assert.equal(seo.type, 'website');
  }
});

test('copy makes no invented location or warranty claims', () => {
  const seo = buildListingCollectionSeo({
    origin: ORIGIN,
    query: { make: 'hyundai', model: 'elantra', year: '2018' }
  });
  for (const text of [seo.title, seo.description]) {
    assert.equal(text.includes('القاهرة الكبرى'), false);
    assert.equal(text.includes('14'), false);
    assert.equal(/ضمان \d/.test(text), false);
  }
});

test('JSON-LD is a CollectionPage with breadcrumbs to the canonical', () => {
  const seo = buildListingCollectionSeo({
    origin: ORIGIN,
    query: { make: 'hyundai', model: 'elantra', year: '2018' }
  });
  const [collection, breadcrumb] = seo.jsonLd['@graph'];
  assert.equal(collection['@type'], 'CollectionPage');
  assert.equal(collection.url, seo.canonical);
  assert.equal(collection.name, 'قطع غيار هيونداي إلنترا 2018');
  assert.equal(breadcrumb['@type'], 'BreadcrumbList');
  assert.deepEqual(
    breadcrumb.itemListElement.map(item => item.item),
    [`${ORIGIN}/`, `${ORIGIN}/listing_page`, seo.canonical]
  );
});

test('injectSeoMeta applies collection meta and strips stale product price', () => {
  const seo = buildListingCollectionSeo({
    origin: ORIGIN,
    query: { make: 'hyundai', model: 'elantra', year: '2018', q: '<script>alert(1)</script>' }
  });
  const html = `<!doctype html><html><head>
    <title>Old</title>
    <meta name="description" content="old">
    <meta property="og:type" content="product">
    <meta property="og:title" content="old">
    <meta property="og:description" content="old">
    <meta property="og:image" content="old">
    <meta property="product:price:amount" content="999">
    <meta property="product:price:currency" content="EGP">
    </head><body></body></html>`;
  const out = injectSeoMeta(html, seo);
  assert.match(out, /<title>قطع غيار هيونداي إلنترا 2018 \| سوق الأصلي<\/title>/);
  assert.match(out, /<meta property="og:type" content="website">/);
  assert.match(out, new RegExp(`<link rel="canonical" href="${ORIGIN}/listing_page\\?make=hyundai&amp;model=elantra&amp;year=2018">`));
  assert.equal(out.includes('product:price'), false);
  assert.match(out, /application\/ld\+json/);
  assert.equal(out.includes('<script>alert(1)</script>'), false);
});
