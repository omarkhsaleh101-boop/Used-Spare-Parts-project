import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createApp, buildSecurityHeaders } from '../server.js';
import {
  buildGoogleMapsDirectionsUrl,
  buildSellerGeocodeQueries,
  calculateDistanceKm,
  enrichSellersWithDistance,
  formatDistanceLabel,
  GMP_ATTRIBUTION_ID,
  GMP_GEOCODE_CACHE_TTL_MS,
  GMP_MAP_ID,
  parseGoogleGeocodeResponse
} from '../src/features/seller/seller-location-map.js';

async function startTestServer(app, t) {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function createMockAdminClient(sellerRows) {
  return {
    from(table) {
      assert.equal(table, 'seller_profiles');
      return {
        select() {
          return {
            limit() {
              return Promise.resolve({ data: sellerRows, error: null });
            },
            eq() {
              return {
                limit() {
                  return Promise.resolve({ data: sellerRows, error: null });
                }
              };
            }
          };
        }
      };
    }
  };
}

test('pure distance, query builder, and Geocoding response parser work accurately', () => {
  // Cairo (Tahrir) to Giza (Pyramids area) ~ 12–15 km
  const km = calculateDistanceKm({ lat: 30.0444, lng: 31.2357 }, { lat: 29.9792, lng: 31.1342 });
  assert.ok(km > 10 && km < 15, `expected ~12km, got ${km}`);
  assert.equal(calculateDistanceKm({ lat: 999, lng: 31 }, { lat: 30, lng: 31 }), null);

  assert.equal(formatDistanceLabel(0.42, 'ar'), 'على بُعد 400 م');
  assert.equal(formatDistanceLabel(3.46, 'en'), '3.5 km away');
  assert.equal(formatDistanceLabel(18.7, 'ar'), 'على بُعد 19 كم');

  const queries = buildSellerGeocodeQueries({
    governorate: 'الجيزة',
    area: 'الهرم',
    address: 'شارع الهرم 66'
  });
  assert.deepEqual(queries, [
    'شارع الهرم 66, الهرم, الجيزة, Egypt',
    'الهرم, الجيزة, Egypt',
    'الجيزة, Egypt'
  ]);

  // Geocoding API v4 response shape
  const v4 = parseGoogleGeocodeResponse({
    results: [{
      placeId: 'ChIJ_v4_place',
      formattedAddress: 'Haram, Giza, Egypt',
      location: { latitude: 29.991, longitude: 31.155 }
    }]
  }, 200);
  assert.equal(v4.ok, true);
  assert.equal(v4.quotaExceeded, false);
  assert.deepEqual(v4.result, {
    lat: 29.991,
    lng: 31.155,
    placeId: 'ChIJ_v4_place',
    formattedAddress: 'Haram, Giza, Egypt'
  });

  // Geocoding API v3 JSON response shape
  const v3 = parseGoogleGeocodeResponse({
    status: 'OK',
    results: [{
      place_id: 'ChIJ_v3_place',
      formatted_address: 'Nasr City, Cairo, Egypt',
      geometry: { location: { lat: 30.0561, lng: 31.3301 } }
    }]
  }, 200);
  assert.equal(v3.ok, true);
  assert.equal(v3.result.lat, 30.0561);

  // Quota exhaustion detection (429 & RESOURCE_EXHAUSTED & OVER_QUERY_LIMIT)
  assert.equal(parseGoogleGeocodeResponse({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429).quotaExceeded, true);
  assert.equal(parseGoogleGeocodeResponse({ status: 'OVER_QUERY_LIMIT' }, 200).quotaExceeded, true);
  // ZERO_RESULTS must NOT be flagged as quota exceeded
  const zero = parseGoogleGeocodeResponse({ status: 'ZERO_RESULTS', results: [] }, 200);
  assert.equal(zero.ok, true);
  assert.equal(zero.quotaExceeded, false);
  assert.equal(zero.result, null);

  // Cache TTL must strictly comply with <= 30-day ToS ceiling
  assert.ok(GMP_GEOCODE_CACHE_TTL_MS <= 30 * 24 * 60 * 60 * 1000);
  assert.equal(GMP_ATTRIBUTION_ID, 'gmp_mcp_codeassist_v1_aistudio');
  assert.equal(GMP_MAP_ID, 'DEMO_MAP_ID');

  // Directions URL validation
  assert.match(buildGoogleMapsDirectionsUrl(30.05, 31.23), /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=/);
  assert.equal(buildGoogleMapsDirectionsUrl('javascript:alert(1)', 31), '');
});

test('enrichSellersWithDistance computes distances and applies radius filtering cleanly', () => {
  const user = { lat: 30.0444, lng: 31.2357 };
  const sellers = [
    { id: 'near', storeName: 'متجر قريب' },
    { id: 'far', storeName: 'متجر بعيد' },
    { id: 'unmapped', storeName: 'بدون إحداثيات' }
  ];
  const locations = {
    near: { lat: 30.06, lng: 31.25 },
    far: { lat: 31.2001, lng: 29.9187 } // Alexandria (~180 km)
  };

  const all = enrichSellersWithDistance(sellers, locations, user, { maxRadiusKm: 0 });
  assert.equal(all.length, 3);
  assert.ok(all[0].distanceKm < 5);
  assert.ok(all[1].distanceKm > 150);
  assert.equal(all[2].distanceKm, null);

  const within25 = enrichSellersWithDistance(sellers, locations, user, { maxRadiusKm: 25 });
  assert.deepEqual(within25.map(s => s.id), ['near']);
});

test('Permissions-Policy enables geolocation=(self) on /sellers and /listing_page routes while preserving geolocation=() on home', async t => {
  const homeHeaders = buildSecurityHeaders({}, '/');
  assert.equal(homeHeaders['Permissions-Policy'], 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()');

  const sellersHeaders = buildSecurityHeaders({}, '/sellers');
  assert.equal(sellersHeaders['Permissions-Policy'], 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()');

  const sellersPageHeaders = buildSecurityHeaders({}, '/sellers_page/code.html');
  assert.equal(sellersPageHeaders['Permissions-Policy'], 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()');

  const listingPageHeaders = buildSecurityHeaders({}, '/listing_page');
  assert.equal(listingPageHeaders['Permissions-Policy'], 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()');

  const app = createApp();
  const base = await startTestServer(app, t);
  const homeRes = await fetch(`${base}/`);
  assert.equal(homeRes.headers.get('permissions-policy'), 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()');
  const sellersRes = await fetch(`${base}/sellers`);
  assert.equal(sellersRes.headers.get('permissions-policy'), 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()');
  const listingRes = await fetch(`${base}/listing_page`);
  assert.equal(listingRes.headers.get('permissions-policy'), 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()');
});

test('GET /api/sellers/map-locations geocodes only verified active sellers, caches repeated addresses, and handles 429 quota cleanly', async t => {
  const sellerRows = [
    { id: '11111111-1111-4111-8111-111111111111', store_name: 'Verified Store A', governorate: 'الجيزة', area: 'الهرم', address: '', is_verified: true, is_suspended: false },
    { id: '22222222-2222-4222-8222-222222222222', store_name: 'Verified Store B Same Area', governorate: 'الجيزة', area: 'الهرم', address: '', is_verified: true, is_suspended: false },
    { id: '33333333-3333-4333-8333-333333333333', store_name: 'Unverified Store', governorate: 'القاهرة', area: 'المعادي', address: '', is_verified: false, is_suspended: false }
  ];

  const fetchedUrls = [];
  const fetchedHeaders = [];
  const mockGeocodeFetcher = async (url, opts) => {
    fetchedUrls.push(String(url));
    fetchedHeaders.push(opts?.headers || {});
    return {
      status: 200,
      async json() {
        return {
          results: [{
            placeId: 'ChIJ_haram_giza',
            formattedAddress: 'Al Haram, Giza, Egypt',
            location: { latitude: 29.9912, longitude: 31.1589 }
          }]
        };
      }
    };
  };

  const app = createApp({
    env: { ...process.env, VITE_GOOGLE_MAPS_API_KEY: 'test_maps_key_not_real' },
    getAdminClient: () => createMockAdminClient(sellerRows),
    geocodeFetcher: mockGeocodeFetcher
  });
  const base = await startTestServer(app, t);

  const res1 = await fetch(`${base}/api/sellers/map-locations?lang=ar`);
  assert.equal(res1.status, 200);
  const body1 = await res1.json();
  assert.equal(body1.configured, true);
  assert.equal(body1.quotaExceeded, false);
  // Both verified sellers resolved; unverified seller MUST NOT appear
  assert.ok(body1.locations['11111111-1111-4111-8111-111111111111']);
  assert.ok(body1.locations['22222222-2222-4222-8222-222222222222']);
  assert.equal(body1.locations['33333333-3333-4333-8333-333333333333'], undefined);
  // Deduplication + caching: two sellers with the same area trigger ONLY 1 outbound API call
  assert.equal(fetchedUrls.length, 1);
  assert.equal(fetchedHeaders[0]['X-Goog-Maps-Solution-ID'], 'gmp_mcp_codeassist_v1_aistudio');
  assert.equal(JSON.stringify(body1).includes('test_maps_key_not_real'), false);

  // Second request hits cache (still 1 outbound call total)
  const res2 = await fetch(`${base}/api/sellers/map-locations?lang=ar`);
  assert.equal(res2.status, 200);
  assert.equal(fetchedUrls.length, 1);

  // Quota exhaustion test returns HTTP 429 with GMP_QUOTA_EXCEEDED
  const quotaApp = createApp({
    env: { ...process.env, VITE_GOOGLE_MAPS_API_KEY: 'test_maps_key_not_real' },
    getAdminClient: () => createMockAdminClient([sellerRows[0]]),
    geocodeFetcher: async () => ({
      status: 429,
      async json() {
        return { error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } };
      }
    })
  });
  const quotaBase = await startTestServer(quotaApp, t);
  const quotaRes = await fetch(`${quotaBase}/api/sellers/map-locations?lang=en`);
  assert.equal(quotaRes.status, 429);
  const quotaBody = await quotaRes.json();
  assert.equal(quotaBody.quotaExceeded, true);
  assert.equal(quotaBody.code, 'GMP_QUOTA_EXCEEDED');
});

test('sellers_page/code.html renders live Google Map thumbnail with explicit revocable مشاركة موقعي consent, modern APIs, and Tier 1/2 quota defense', async () => {
  const html = await readFile(new URL('../sellers_page/code.html', import.meta.url), 'utf8');

  // Real Google Map thumbnail rendered immediately + explicit revocable buyer location sharing
  assert.match(html, /id="nearby-sellers-google-map"/);
  assert.match(html, /initializeSellersMapThumbnail\(\)/);
  assert.match(html, /id="grant-location-consent-btn"/);
  assert.match(html, /مشاركة موقعي/);
  assert.match(html, /id="revoke-location-consent-btn"/);
  assert.match(html, /maps\.google\.com\/help\/terms_maps\/\?utm_campaign=gmp_mcp_codeassist_v1_aistudio/);
  assert.match(html, /policies\.google\.com\/privacy\?utm_campaign=gmp_mcp_codeassist_v1_aistudio/);

  // Two-tier Demo Key quota defense & required sticky top banner
  assert.match(html, /window\.gm_authFailure/);
  assert.match(html, /OverQuotaMapError/);
  assert.match(html, /gmp-quota-exceeded/);
  assert.match(html, /https:\/\/developers\.google\.com\/maps\/ai\/ai-studio\?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors/);

  // Modern Google Maps Platform APIs only (no deprecated Marker, Geocoder, DirectionsService, or PinElement.element)
  assert.match(html, /importLibrary\("maps"\)/);
  assert.match(html, /importLibrary\("marker"\)/);
  assert.match(html, /AdvancedMarkerElement/);
  assert.match(html, /PinElement/);
  assert.match(html, /glyphText/);
  assert.match(html, /internalUsageAttributionIds:\s*\[GMP_ATTRIBUTION_ID\]/);
  assert.match(html, /mapId:\s*GMP_MAP_ID/);
  assert.doesNotMatch(html, /new\s+(?:window\.)?google\.maps\.Marker\b/);
  assert.doesNotMatch(html, /new\s+(?:window\.)?google\.maps\.Geocoder\b/);
  assert.doesNotMatch(html, /new\s+(?:window\.)?google\.maps\.DirectionsService\b/);
  assert.doesNotMatch(html, /pin\.element\b/);
  assert.doesNotMatch(html, /gmp_git_agentskills_v1/);
});
