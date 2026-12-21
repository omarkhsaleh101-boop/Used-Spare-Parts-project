import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createApp } from '../server.js';
import {
  buildListingSeo,
  buildSitemapXml,
  injectSeoMeta,
  isValidRequestHost,
  resolveSeoOrigin
} from '../src/shared/server/seo-meta.js';

const ORIGIN = 'https://souq.example.com';

function createMockAdminClient(seed = {}) {
  const db = {
    seller_profiles: [...(seed.seller_profiles || [])],
    listings: [...(seed.listings || [])]
  };
  function makeBuilder(table) {
    const state = { filters: [], orderBy: null, limitVal: null };
    const run = () => {
      let rows = [...(db[table] || [])];
      for (const fn of state.filters) rows = rows.filter(fn);
      if (state.orderBy) {
        const { col, ascending } = state.orderBy;
        rows.sort((a, b) => ascending
          ? String(a[col] ?? '').localeCompare(String(b[col] ?? ''))
          : String(b[col] ?? '').localeCompare(String(a[col] ?? '')));
      }
      if (state.limitVal != null) rows = rows.slice(0, state.limitVal);
      return rows;
    };
    const builder = {
      select() { return builder; },
      eq(col, val) { state.filters.push(row => row[col] === val); return builder; },
      order(col, opts = {}) { state.orderBy = { col, ascending: opts.ascending !== false }; return builder; },
      limit(n) { state.limitVal = n; return builder; },
      async maybeSingle() { return { data: run()[0] || null, error: null }; },
      then(resolve, reject) {
        return Promise.resolve({ data: run(), error: null }).then(resolve, reject);
      }
    };
    return builder;
  }
  return { from: table => makeBuilder(table) };
}

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function seedData() {
  const sellerId = crypto.randomUUID();
  const unverifiedSellerId = crypto.randomUUID();
  const suspendedSellerId = crypto.randomUUID();
  const listingId = crypto.randomUUID();
  const draftId = crypto.randomUUID();
  const baseListing = {
    seller_id: sellerId,
    seller_profile_id: sellerId,
    part_name: 'دينامو أصلي',
    part_number: 'ALT-123',
    make: 'toyota',
    model: 'corolla_e170',
    year: '2020',
    category: 'electrical',
    condition: 'استيراد',
    price: 8500,
    quantity: 2,
    reserved_quantity: 0,
    track_inventory: true,
    warranty_days: 14,
    photo_urls: ['https://cdn.example.com/photos/dynamo.jpg'],
    seller_name: 'محل النور',
    seller_location: 'القاهرة',
    fitment_evidence: '',
    status: 'approved',
    is_available: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-10T00:00:00.000Z'
  };
  return {
    sellerId,
    unverifiedSellerId,
    suspendedSellerId,
    listingId,
    draftId,
    seed: {
      seller_profiles: [
        {
          id: sellerId, store_name: 'محل النور', seller_name: 'أحمد',
          governorate: 'القاهرة', area: 'مدينة نصر', address: '',
          is_verified: true, is_suspended: false, created_at: '2026-01-01T00:00:00.000Z'
        },
        {
          id: unverifiedSellerId, store_name: 'تاجر غير موثّق', seller_name: '',
          governorate: 'الجيزة', area: '', address: '',
          is_verified: false, is_suspended: false, created_at: '2026-01-02T00:00:00.000Z'
        },
        {
          id: suspendedSellerId, store_name: 'تاجر موقوف سرّي', seller_name: '',
          governorate: 'الجيزة', area: '', address: '',
          is_verified: true, is_suspended: true, created_at: '2026-01-03T00:00:00.000Z'
        }
      ],
      listings: [
        { ...baseListing, id: listingId },
        { ...baseListing, id: draftId, part_name: 'مسودة سرّية', price: 999, status: 'pending' },
        { ...baseListing, id: crypto.randomUUID(), part_name: 'غير متاحة', is_available: false },
        { ...baseListing, id: crypto.randomUUID(), part_name: 'خلصت من المخزن', quantity: 1, reserved_quantity: 1 },
        {
          ...baseListing, id: crypto.randomUUID(), part_name: 'قطعة تاجر غير موثّق',
          seller_id: unverifiedSellerId, seller_profile_id: unverifiedSellerId
        },
        {
          ...baseListing, id: crypto.randomUUID(), part_name: 'قطعة تاجر موقوف',
          seller_id: suspendedSellerId, seller_profile_id: suspendedSellerId
        },
        { ...baseListing, id: 'dummy-v2__toyota__corolla__2020__c0__s0__n1', part_name: 'قطعة تجريبية' }
      ]
    }
  };
}

function makeApp(seed) {
  return createApp({
    env: { PUBLIC_APP_URL: ORIGIN },
    logger: { warn() {}, error() {}, log() {} },
    getAdminClient: () => createMockAdminClient(seed)
  });
}

test('seo-meta: listing meta escapes hostile names and JSON-LD cannot break out', () => {
  const listingId = crypto.randomUUID();
  const seo = buildListingSeo({
    origin: ORIGIN,
    listing: {
      id: listingId,
      part_name: 'دينامو "><script>alert(1)</script>',
      make: 'toyota', model: 'corolla_e170', year: '2020',
      price: 8500, photo_urls: ['https://cdn.example.com/a.jpg?x=1&y=2'],
      part_number: 'A&B'
    },
    seller: { store_name: 'محل <النور>', governorate: 'القاهرة' }
  });
  const html = injectSeoMeta(
    '<html><head><title>old</title><meta name="description" content="old">' +
    '<meta property="og:title" content="old"><script type="application/ld+json">{}</script></head><body></body></html>',
    seo
  );
  assert.ok(!html.includes('<script>alert(1)</script>'), 'raw script must not survive injection');
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /property="product:price:amount" content="8500"/);
  assert.match(html, /property="product:price:currency" content="EGP"/);
  assert.match(html, new RegExp(`rel="canonical" href="${ORIGIN}/product_info_page\\?id=${listingId}"`));
  const jsonLd = JSON.parse(html.match(/application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const product = jsonLd['@graph'][0];
  assert.equal(product['@type'], 'Product');
  assert.equal(product.offers.price, '8500');
  assert.equal(product.offers.priceCurrency, 'EGP');
  assert.equal(product.offers.seller.name, 'محل <النور>');
  assert.equal(product.offers.seller.address.addressRegion, 'القاهرة');
  assert.deepEqual(product.image, ['https://cdn.example.com/a.jpg?x=1&y=2']);
});

test('seo-meta: origin prefers env and only trusts a validated request host', () => {
  const req = host => ({ headers: { host }, protocol: 'https', get: () => host });
  assert.equal(resolveSeoOrigin(req('evil.example.com'), { PUBLIC_APP_URL: `${ORIGIN}/` }), ORIGIN);
  assert.equal(resolveSeoOrigin(req('souq.example.com'), {}), 'https://souq.example.com');
  assert.equal(resolveSeoOrigin(req('127.0.0.1:3000'), {}), 'https://127.0.0.1:3000');
  for (const bad of ['evil.com" onload="x', 'a b.com', 'user@evil.com', 'evil.com/path', '-bad.com', 'evil.com:99999']) {
    assert.equal(isValidRequestHost(bad), false, bad);
    assert.equal(resolveSeoOrigin(req(bad), {}), 'https://localhost', bad);
  }
});

test('seo-meta: sitemap includes only public rows and respects caps', () => {
  const { seed, listingId, sellerId } = seedData();
  const xml = buildSitemapXml({ origin: ORIGIN, listings: seed.listings, sellers: seed.seller_profiles });
  assert.match(xml, new RegExp(`/product_info_page\\?id=${listingId}`));
  assert.match(xml, new RegExp(`/seller_profile\\?id=${sellerId}`));
  assert.match(xml, /<lastmod>2026-12-10<\/lastmod>/);
  assert.ok(!xml.includes('dummy-v2__'));
  assert.equal((xml.match(/product_info_page\?id=/g) || []).length, 1, 'only the one public listing');
  assert.equal((xml.match(/seller_profile\?id=/g) || []).length, 1, 'only the verified seller');

  const manySellers = Array.from({ length: 1005 }, () => ({
    id: crypto.randomUUID(), is_verified: true, is_suspended: false
  }));
  const manyListings = Array.from({ length: 5005 }, () => ({
    id: crypto.randomUUID(), seller_id: manySellers[0].id, seller_profile_id: manySellers[0].id,
    status: 'approved', is_available: true, track_inventory: false
  }));
  const capped = buildSitemapXml({ origin: ORIGIN, listings: manyListings, sellers: manySellers });
  assert.equal((capped.match(/product_info_page\?id=/g) || []).length, 5000);
  assert.equal((capped.match(/seller_profile\?id=/g) || []).length, 1000);
});

test('product page serves server-side Arabic share preview with real photo/price/seller', async () => {
  const { seed, listingId } = seedData();
  await withServer(makeApp(seed), async base => {
    const res = await fetch(`${base}/product_info_page?id=${listingId}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('link') || '', new RegExp(`<${ORIGIN}/product_info_page\\?id=${listingId}>; rel="canonical"`));
    const html = await res.text();
    assert.match(html, /<title>[^<]*دينامو أصلي[^<]*8,500 جنيه[^<]*سوق الأصلي<\/title>/);
    assert.match(html, /property="og:image" content="https:\/\/cdn\.example\.com\/photos\/dynamo\.jpg"/);
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
    assert.match(html, /property="og:description" content="[^"]*محل النور[^"]*القاهرة/);
    const jsonLd = JSON.parse(html.match(/id="product-jsonld"[^>]*>([\s\S]*?)<\/script>/)[1]);
    assert.equal(jsonLd['@graph'][0].offers.price, '8500');
    assert.equal(jsonLd['@graph'][0].offers.availability, 'https://schema.org/InStock');
    // WhatsApp share button (share, not seller contact) is present.
    assert.match(html, /id="detail-share-whatsapp-btn"/);
    const productPageJs = await readFile(new URL('../src/features/listings/product-info.page.js', import.meta.url), 'utf8');
    assert.match(productPageJs, /https:\/\/wa\.me\/\?text=\$\{encodeURIComponent\(text\)\}/, 'share link is built in JS, no static wa.me href');
    assert.match(html, /شارك القطعة على واتساب/);
  });
});

test('product page falls back to site defaults without leaking draft/dummy data', async () => {
  const { seed, draftId } = seedData();
  await withServer(makeApp(seed), async base => {
    const draftRes = await fetch(`${base}/product_info_page?id=${draftId}`);
    const draftHtml = await draftRes.text();
    assert.match(draftHtml, /<title>تفاصيل قطعة الغيار الأصلية \| سوق الأصلي<\/title>/);
    assert.ok(!draftHtml.includes('مسودة سرّية'), 'draft part name must not leak');
    assert.ok(!draftHtml.includes('product:price:amount'), 'draft price must not leak');
    assert.equal(draftRes.headers.get('x-robots-tag'), 'noindex, follow');

    const dummyRes = await fetch(`${base}/product_info_page?id=dummy-v2__toyota__corolla__2020__c0__s0__n1`);
    const dummyHtml = await dummyRes.text();
    assert.ok(!dummyHtml.includes('قطعة تجريبية'));

    const missingRes = await fetch(`${base}/product_info_page`);
    const missingHtml = await missingRes.text();
    assert.match(missingHtml, /<title>تفاصيل قطعة الغيار الأصلية \| سوق الأصلي<\/title>/);
    assert.match(missingHtml, new RegExp(`rel="canonical" href="${ORIGIN}/product_info_page"`));
    assert.equal(missingRes.headers.get('x-robots-tag'), null);
  });
});

test('seller page serves verified seller preview and hides suspended sellers', async () => {
  const { seed, sellerId, suspendedSellerId } = seedData();
  await withServer(makeApp(seed), async base => {
    const res = await fetch(`${base}/seller_profile?id=${sellerId}`);
    const html = await res.text();
    assert.match(html, /<title>[^<]*محل النور[^<]*القاهرة[^<]*سوق الأصلي<\/title>/);
    assert.match(html, /property="og:type" content="profile"/);
    const jsonLd = JSON.parse(html.match(/id="seller-profile-ld-json"[^>]*>([\s\S]*?)<\/script>/)[1]);
    assert.equal(jsonLd['@type'], 'AutoPartsStore');
    assert.equal(jsonLd.name, 'محل النور');
    assert.equal(jsonLd.address.addressRegion, 'القاهرة');
    assert.match(html, /1 قطعة غيار أصلية متاحة/, 'real active-listing count');

    const suspendedRes = await fetch(`${base}/seller_profile?id=${suspendedSellerId}`);
    const suspendedHtml = await suspendedRes.text();
    assert.match(suspendedHtml, /<title>ملف التاجر \| سوق الأصلي<\/title>/);
    assert.ok(!suspendedHtml.includes('تاجر موقوف سرّي'), 'suspended seller must not leak');
    assert.equal(suspendedRes.headers.get('x-robots-tag'), 'noindex, follow');
  });
});

test('dynamic sitemap + robots expose only public URLs with cache headers', async () => {
  const { seed, listingId, sellerId, draftId, suspendedSellerId } = seedData();
  await withServer(makeApp(seed), async base => {
    const res = await fetch(`${base}/sitemap.xml`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/xml/);
    assert.match(res.headers.get('cache-control') || '', /max-age=3600/);
    const xml = await res.text();
    assert.match(xml, new RegExp(`<loc>${ORIGIN}/</loc>`));
    assert.match(xml, new RegExp(`<loc>${ORIGIN}/product_info_page\\?id=${listingId}</loc>`));
    assert.match(xml, new RegExp(`<loc>${ORIGIN}/seller_profile\\?id=${sellerId}</loc>`));
    assert.ok(!xml.includes(draftId));
    assert.ok(!xml.includes(suspendedSellerId));
    assert.ok(!xml.includes('dummy-v2__'));

    const robots = await (await fetch(`${base}/robots.txt`)).text();
    assert.match(robots, new RegExp(`Sitemap: ${ORIGIN}/sitemap\\.xml`));
    assert.match(robots, /Disallow: \/api\//);
  });
});

test('sitemap degrades to static URLs when the DB is unavailable', async () => {
  const app = createApp({
    env: { PUBLIC_APP_URL: ORIGIN },
    logger: { warn() {}, error() {}, log() {} },
    getAdminClient: () => { throw new Error('no supabase'); }
  });
  await withServer(app, async base => {
    const res = await fetch(`${base}/sitemap.xml`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control') || '', /max-age=60/);
    const xml = await res.text();
    assert.match(xml, new RegExp(`<loc>${ORIGIN}/listing_page</loc>`));
    assert.ok(!xml.includes('product_info_page?id='));
  });
});
