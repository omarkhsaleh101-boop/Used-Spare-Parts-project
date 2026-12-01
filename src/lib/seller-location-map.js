/**
 * Pure helpers for the Nearby Sellers Google Maps experience.
 * Shared across server-side Geocoding proxy (server.js) and client UI (sellers_page).
 */

export const GMP_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
export const GMP_MAP_ID = 'DEMO_MAP_ID';
export const GMP_GEOCODE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (strictly <= 30-day ToS ceiling)
export const GMP_GEOCODE_CACHE_MAX_ENTRIES = 500;

export const NEARBY_RADIUS_OPTIONS_KM = [10, 25, 50, 0]; // 0 = All distances

export function isValidCoordinatePair(point) {
  if (!point || typeof point !== 'object') return false;
  const lat = Number(point.lat);
  const lng = Number(point.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/**
 * Computes great-circle distance between two { lat, lng } coordinates in kilometers (Haversine).
 */
export function calculateDistanceKm(origin, target) {
  if (!isValidCoordinatePair(origin) || !isValidCoordinatePair(target)) {
    return null;
  }
  const earthRadiusKm = 6371;
  const toRad = deg => (deg * Math.PI) / 180;
  const dLat = toRad(Number(target.lat) - Number(origin.lat));
  const dLng = toRad(Number(target.lng) - Number(origin.lng));
  const lat1 = toRad(Number(origin.lat));
  const lat2 = toRad(Number(target.lat));

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const a = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(earthRadiusKm * c * 10) / 10;
}

export function formatDistanceLabel(distanceKm, lang = 'ar') {
  const num = Number(distanceKm);
  if (!Number.isFinite(num) || num < 0) return '';
  const isEn = String(lang || '').toLowerCase().startsWith('en');
  if (num < 1) {
    const meters = Math.max(50, Math.round((num * 1000) / 50) * 50);
    return isEn ? `${meters} m away` : `على بُعد ${meters} م`;
  }
  const rounded = num >= 10 ? Math.round(num) : Math.round(num * 10) / 10;
  return isEn ? `${rounded} km away` : `على بُعد ${rounded} كم`;
}

function cleanAddressToken(value) {
  return String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Builds ordered geocoding candidate strings (most specific -> governorate fallback)
 * strictly from non-PII public store location fields in Egypt.
 */
export function buildSellerGeocodeQueries(seller = {}) {
  const gov = cleanAddressToken(seller.governorate);
  const area = cleanAddressToken(seller.area);
  const addr = cleanAddressToken(seller.address);
  const queries = [];
  const seen = new Set();

  const pushUnique = parts => {
    const filtered = parts.map(cleanAddressToken).filter(Boolean);
    if (!filtered.length) return;
    const text = `${filtered.join(', ')}, Egypt`;
    const key = text.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      queries.push(text);
    }
  };

  if (addr && (area || gov)) {
    pushUnique([addr, area, gov]);
  }
  if (area && gov) {
    pushUnique([area, gov]);
  }
  if (gov) {
    pushUnique([gov]);
  }
  if (addr && !area && !gov) {
    pushUnique([addr]);
  }

  return queries;
}

/**
 * Parses Google Maps Geocoding REST responses (both v4 and legacy JSON v3 shapes).
 * Detects quota exhaustion explicitly without flagging ZERO_RESULTS as quota.
 */
export function parseGoogleGeocodeResponse(payload, httpStatus = 200) {
  const topStatus = String(payload?.status || '').toUpperCase();
  const errorStatus = String(payload?.error?.status || '').toUpperCase();
  const errorMessage = String(payload?.error?.message || payload?.error_message || '').trim();

  if (
    httpStatus === 429 ||
    errorStatus === 'RESOURCE_EXHAUSTED' ||
    topStatus === 'OVER_QUERY_LIMIT' ||
    topStatus === 'OVER_DAILY_LIMIT'
  ) {
    return {
      ok: false,
      quotaExceeded: true,
      result: null,
      error: errorMessage || 'Google Maps Platform quota exceeded'
    };
  }

  if (httpStatus >= 400) {
    return {
      ok: false,
      quotaExceeded: false,
      result: null,
      error: errorMessage || `HTTP ${httpStatus}`
    };
  }

  const results = Array.isArray(payload?.results) ? payload.results : [];
  if (!results.length) {
    return { ok: true, quotaExceeded: false, result: null };
  }

  const first = results[0] || {};
  // Geocoding API v4 shape: results[0].location.{latitude, longitude}
  const v4Lat = first?.location?.latitude;
  const v4Lng = first?.location?.longitude;
  if (isValidCoordinatePair({ lat: v4Lat, lng: v4Lng })) {
    return {
      ok: true,
      quotaExceeded: false,
      result: {
        lat: Number(v4Lat),
        lng: Number(v4Lng),
        placeId: String(first.placeId || '').trim(),
        formattedAddress: String(first.formattedAddress || '').trim()
      }
    };
  }

  // Geocoding API JSON v3 shape: results[0].geometry.location.{lat, lng}
  const v3Lat = first?.geometry?.location?.lat;
  const v3Lng = first?.geometry?.location?.lng;
  if (isValidCoordinatePair({ lat: v3Lat, lng: v3Lng })) {
    return {
      ok: true,
      quotaExceeded: false,
      result: {
        lat: Number(v3Lat),
        lng: Number(v3Lng),
        placeId: String(first.place_id || '').trim(),
        formattedAddress: String(first.formatted_address || '').trim()
      }
    };
  }

  return { ok: true, quotaExceeded: false, result: null };
}

/**
 * Enriches sellers with computed Haversine distances from userLocation,
 * optionally filtering by maxRadiusKm (> 0) and sorting by nearest when requested.
 */
export function enrichSellersWithDistance(sellers = [], locationsById = {}, userLocation = null, { maxRadiusKm = 0 } = {}) {
  const hasUserLoc = isValidCoordinatePair(userLocation);
  const radiusLimit = Number(maxRadiusKm) > 0 ? Number(maxRadiusKm) : 0;

  const enriched = (Array.isArray(sellers) ? sellers : []).map(seller => {
    const coord = locationsById && seller?.id ? locationsById[seller.id] : null;
    const validCoord = isValidCoordinatePair(coord)
      ? {
          lat: Number(coord.lat),
          lng: Number(coord.lng),
          formattedAddress: String(coord.formattedAddress || '').trim(),
          placeId: String(coord.placeId || '').trim()
        }
      : null;
    const distanceKm = hasUserLoc && validCoord ? calculateDistanceKm(userLocation, validCoord) : null;
    return {
      ...seller,
      coordinates: validCoord,
      distanceKm
    };
  });

  if (!hasUserLoc || !radiusLimit) {
    return enriched;
  }

  return enriched.filter(item => item.distanceKm != null && item.distanceKm <= radiusLimit);
}

export function buildGoogleMapsDirectionsUrl(lat, lng) {
  if (!isValidCoordinatePair({ lat, lng })) return '';
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${Number(lat)},${Number(lng)}`)}`;
}
