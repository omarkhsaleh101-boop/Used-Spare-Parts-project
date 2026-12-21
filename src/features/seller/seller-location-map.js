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

/**
 * Major Egyptian auto-parts districts & all 27 governorate centers.
 * Specific districts are listed BEFORE broad governorate entries so text
 * matching (e.g. "القاهرة، مدينة الحرفيين") resolves to the exact district.
 */
export const EGYPT_AREA_COORDINATES = Object.freeze([
  // Greater Cairo districts
  Object.freeze({ id: 'cairo_herafyeen', group: 'greater_cairo', ar: 'القاهرة - مدينة الحرفيين / السلام', en: 'Cairo - El Herafyeen / El Salam', lat: 30.1456, lng: 31.3894, keywords: ['الحرفيين', 'مدينة الحرفيين', 'herafyeen', 'السلام', 'el salam', 'مدينة السلام'] }),
  Object.freeze({ id: 'cairo_nasr_city', group: 'greater_cairo', ar: 'القاهرة - مدينة نصر', en: 'Cairo - Nasr City', lat: 30.0561, lng: 31.3301, keywords: ['مدينة نصر', 'nasr city'] }),
  Object.freeze({ id: 'cairo_downtown', group: 'greater_cairo', ar: 'القاهرة - وسط البلد / التوفيقية', en: 'Cairo - Downtown / Tawfikia', lat: 30.0507, lng: 31.2398, keywords: ['وسط البلد', 'التوفيقية', 'توفيقية', 'العتبة', 'رمسيس', 'عابدين', 'downtown', 'tawfikia', 'tahrir'] }),
  Object.freeze({ id: 'cairo_heliopolis', group: 'greater_cairo', ar: 'القاهرة - مصر الجديدة / جسر السويس', en: 'Cairo - Heliopolis', lat: 30.0911, lng: 31.3249, keywords: ['مصر الجديدة', 'heliopolis', 'جسر السويس', 'النزهة', 'روكسي', 'الألف مسكن'] }),
  Object.freeze({ id: 'cairo_maadi', group: 'greater_cairo', ar: 'القاهرة - المعادي / صقر قريش', en: 'Cairo - Maadi', lat: 29.9602, lng: 31.2569, keywords: ['المعادي', 'maadi', 'صقر قريش', 'دار السلام', 'حلوان'] }),
  Object.freeze({ id: 'cairo_new_cairo', group: 'greater_cairo', ar: 'القاهرة الجديدة - التجمع الخامس', en: 'New Cairo - Fifth Settlement', lat: 30.0074, lng: 31.4913, keywords: ['التجمع', 'القاهرة الجديدة', 'new cairo', 'الرحاب', 'مدينتي', 'الشروق'] }),
  Object.freeze({ id: 'cairo_shubra', group: 'greater_cairo', ar: 'القاهرة - شبرا', en: 'Cairo - Shubra', lat: 30.0772, lng: 31.2452, keywords: ['شبرا', 'shubra', 'روض الفرج'] }),
  Object.freeze({ id: 'cairo_abbasiya', group: 'greater_cairo', ar: 'القاهرة - العباسية / حدائق القبة', en: 'Cairo - Abbasiya', lat: 30.0686, lng: 31.2818, keywords: ['العباسية', 'abbasiya', 'حدائق القبة', 'الوايلي', 'الزيتون', 'عين شمس', 'المطرية'] }),
  Object.freeze({ id: 'giza_faisal', group: 'greater_cairo', ar: 'الجيزة - فيصل / الهرم', en: 'Giza - Faisal / Haram', lat: 30.0028, lng: 31.1782, keywords: ['فيصل', 'الهرم', 'faisal', 'haram', 'الطالبية', 'العمرانية', 'المريوطية'] }),
  Object.freeze({ id: 'giza_mohandessin', group: 'greater_cairo', ar: 'الجيزة - المهندسين / الدقي', en: 'Giza - Mohandessin / Dokki', lat: 30.0558, lng: 31.2014, keywords: ['المهندسين', 'الدقي', 'العجوزة', 'mohandessin', 'dokki', 'agouza'] }),
  Object.freeze({ id: 'giza_october', group: 'greater_cairo', ar: 'الجيزة - 6 أكتوبر / الشيخ زايد', en: 'Giza - 6th of October / Zayed', lat: 29.9602, lng: 30.9277, keywords: ['أكتوبر', 'اكتوبر', '6 اكتوبر', 'الشيخ زايد', 'زايد', 'october', 'zayed'] }),
  Object.freeze({ id: 'giza_imbaba', group: 'greater_cairo', ar: 'الجيزة - إمبابة / الوراق', en: 'Giza - Imbaba / Warraq', lat: 30.0754, lng: 31.2089, keywords: ['إمبابة', 'امبابة', 'الوراق', 'بشتيل', 'imbaba'] }),

  // 27 Governorates
  Object.freeze({ id: 'cairo', group: 'governorate', ar: 'القاهرة (وسط المدينة)', en: 'Cairo', lat: 30.0444, lng: 31.2357, keywords: ['القاهرة', 'cairo'] }),
  Object.freeze({ id: 'giza', group: 'governorate', ar: 'الجيزة', en: 'Giza', lat: 30.0131, lng: 31.2089, keywords: ['الجيزة', 'giza'] }),
  Object.freeze({ id: 'alexandria', group: 'governorate', ar: 'الإسكندرية', en: 'Alexandria', lat: 31.2001, lng: 29.9187, keywords: ['الإسكندرية', 'الاسكندرية', 'alexandria', 'سموحة', 'سيدي بشر', 'العجمي'] }),
  Object.freeze({ id: 'qalyubia', group: 'governorate', ar: 'القليوبية (بنها / شبرا الخيمة)', en: 'Qalyubia', lat: 30.1286, lng: 31.2422, keywords: ['القليوبية', 'قليوبية', 'شبرا الخيمة', 'بنها', 'الخانكة', 'العبور', 'qalyubia', 'banha', 'obour'] }),
  Object.freeze({ id: 'dakahlia', group: 'governorate', ar: 'الدقهلية (المنصورة)', en: 'Dakahlia (Mansoura)', lat: 31.0409, lng: 31.3785, keywords: ['الدقهلية', 'المنصورة', 'dakahlia', 'mansoura'] }),
  Object.freeze({ id: 'sharqia', group: 'governorate', ar: 'الشرقية (الزقازيق / العاشر)', en: 'Sharqia (Zagazig)', lat: 30.5852, lng: 31.5020, keywords: ['الشرقية', 'الزقازيق', 'العاشر من رمضان', 'sharqia', 'zagazig'] }),
  Object.freeze({ id: 'gharbia', group: 'governorate', ar: 'الغربية (طنطا / المحلة)', en: 'Gharbia (Tanta)', lat: 30.7865, lng: 31.0004, keywords: ['الغربية', 'طنطا', 'المحلة', 'gharbia', 'tanta'] }),
  Object.freeze({ id: 'monufia', group: 'governorate', ar: 'المنوفية (شبين الكوم)', en: 'Monufia', lat: 30.5526, lng: 31.0101, keywords: ['المنوفية', 'شبين الكوم', 'قويسنا', 'السادات', 'monufia'] }),
  Object.freeze({ id: 'beheira', group: 'governorate', ar: 'البحيرة (دمنهور)', en: 'Beheira (Damanhour)', lat: 31.0341, lng: 30.4682, keywords: ['البحيرة', 'دمنهور', 'كفر الدوار', 'beheira'] }),
  Object.freeze({ id: 'kafr_el_sheikh', group: 'governorate', ar: 'كفر الشيخ', en: 'Kafr El Sheikh', lat: 31.1107, lng: 30.9388, keywords: ['كفر الشيخ', 'kafr el sheikh'] }),
  Object.freeze({ id: 'damietta', group: 'governorate', ar: 'دمياط', en: 'Damietta', lat: 31.4175, lng: 31.8144, keywords: ['دمياط', 'damietta'] }),
  Object.freeze({ id: 'port_said', group: 'governorate', ar: 'بورسعيد', en: 'Port Said', lat: 31.2653, lng: 32.3019, keywords: ['بورسعيد', 'port said'] }),
  Object.freeze({ id: 'ismailia', group: 'governorate', ar: 'الإسماعيلية', en: 'Ismailia', lat: 30.5965, lng: 32.2715, keywords: ['الإسماعيلية', 'الاسماعيلية', 'ismailia'] }),
  Object.freeze({ id: 'suez', group: 'governorate', ar: 'السويس', en: 'Suez', lat: 29.9668, lng: 32.5498, keywords: ['السويس', 'suez'] }),
  Object.freeze({ id: 'fayoum', group: 'governorate', ar: 'الفيوم', en: 'Fayoum', lat: 29.3084, lng: 30.8428, keywords: ['الفيوم', 'fayoum'] }),
  Object.freeze({ id: 'beni_suef', group: 'governorate', ar: 'بني سويف', en: 'Beni Suef', lat: 29.0661, lng: 31.0994, keywords: ['بني سويف', 'beni suef'] }),
  Object.freeze({ id: 'minya', group: 'governorate', ar: 'المنيا', en: 'Minya', lat: 28.0871, lng: 30.7618, keywords: ['المنيا', 'minya'] }),
  Object.freeze({ id: 'asyut', group: 'governorate', ar: 'أسيوط', en: 'Asyut', lat: 27.1783, lng: 31.1859, keywords: ['أسيوط', 'اسيوط', 'asyut'] }),
  Object.freeze({ id: 'sohag', group: 'governorate', ar: 'سوهاج', en: 'Sohag', lat: 26.5591, lng: 31.6957, keywords: ['سوهاج', 'sohag'] }),
  Object.freeze({ id: 'qena', group: 'governorate', ar: 'قنا', en: 'Qena', lat: 26.1551, lng: 32.7160, keywords: ['قنا', 'qena'] }),
  Object.freeze({ id: 'luxor', group: 'governorate', ar: 'الأقصر', en: 'Luxor', lat: 25.6872, lng: 32.6396, keywords: ['الأقصر', 'الاقصر', 'luxor'] }),
  Object.freeze({ id: 'aswan', group: 'governorate', ar: 'أسوان', en: 'Aswan', lat: 24.0889, lng: 32.8998, keywords: ['أسوان', 'اسوان', 'aswan'] }),
  Object.freeze({ id: 'red_sea', group: 'governorate', ar: 'البحر الأحمر (الغردقة)', en: 'Red Sea (Hurghada)', lat: 27.2579, lng: 33.8116, keywords: ['البحر الأحمر', 'الغردقة', 'hurghada', 'red sea'] }),
  Object.freeze({ id: 'matrouh', group: 'governorate', ar: 'مطروح', en: 'Matrouh', lat: 31.3543, lng: 27.2373, keywords: ['مطروح', 'مرسى مطروح', 'matrouh'] }),
  Object.freeze({ id: 'new_valley', group: 'governorate', ar: 'الوادي الجديد', en: 'New Valley', lat: 25.4514, lng: 30.5463, keywords: ['الوادي الجديد', 'الخارجة', 'new valley'] }),
  Object.freeze({ id: 'north_sinai', group: 'governorate', ar: 'شمال سيناء (العريش)', en: 'North Sinai', lat: 31.1321, lng: 33.8033, keywords: ['شمال سيناء', 'العريش', 'north sinai'] }),
  Object.freeze({ id: 'south_sinai', group: 'governorate', ar: 'جنوب سيناء (شرم الشيخ)', en: 'South Sinai', lat: 27.9158, lng: 34.3299, keywords: ['جنوب سيناء', 'شرم الشيخ', 'south sinai', 'sharm'] })
]);

function normalizeEgyptLocationToken(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u0622\u0623\u0625]/g, 'ا')
    .replace(/\u0629/g, 'ه')
    .replace(/\u0649/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveEgyptAreaById(areaId) {
  const cleanId = String(areaId || '').trim().toLowerCase();
  if (!cleanId) return null;
  const hit = EGYPT_AREA_COORDINATES.find(entry => entry.id === cleanId);
  if (!hit) return null;
  return {
    areaId: hit.id,
    lat: hit.lat,
    lng: hit.lng,
    labelAr: hit.ar,
    labelEn: hit.en
  };
}

export function resolveEgyptLocationCoordinates(locationText) {
  const normalized = normalizeEgyptLocationToken(locationText);
  if (!normalized) return null;
  for (const entry of EGYPT_AREA_COORDINATES) {
    for (const kw of entry.keywords) {
      const normKw = normalizeEgyptLocationToken(kw);
      if (normKw && normalized.includes(normKw)) {
        return {
          areaId: entry.id,
          lat: entry.lat,
          lng: entry.lng,
          labelAr: entry.ar,
          labelEn: entry.en
        };
      }
    }
  }
  return null;
}

