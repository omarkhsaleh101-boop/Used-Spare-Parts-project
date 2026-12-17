import { parsePartCondition } from './part-condition.js';
import { hasUploadedProductPhoto } from './part-placeholders.js';
import { calculateDistanceKm, isValidCoordinatePair, resolveEgyptLocationCoordinates } from './seller-location-map.js';

export const LISTING_SORT_OPTIONS = Object.freeze([
  'recommended',
  'price_asc',
  'price_desc',
  'nearest'
]);

export function normalizeSortOption(raw) {
  const value = String(raw || '').trim().toLowerCase();
  return LISTING_SORT_OPTIONS.includes(value) ? value : 'recommended';
}

export function normalizePartTypeFilter(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (value === 'used' || value === 'imported') return 'used';
  if (value === 'new') return 'new';
  return '';
}

export function normalizeConditionGradeFilter(raw) {
  const value = String(raw || '').trim().toLowerCase();
  return ['perfect', 'good', 'fair'].includes(value) ? value : '';
}

export function normalizePriceBound(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const num = Number(text);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

export function normalizeBooleanFilter(raw) {
  if (raw === true || raw === 1) return true;
  const text = String(raw ?? '').trim().toLowerCase();
  return text === '1' || text === 'true' || text === 'yes';
}

export function resolveListingPartType(item = {}) {
  const direct = String(item?.partType ?? item?.part_type ?? '').trim().toLowerCase();
  if (direct === 'used' || direct === 'new') return direct;
  return parsePartCondition(item).partType;
}

export function resolveListingConditionGrade(item = {}) {
  const direct = String(item?.conditionGrade ?? item?.condition_grade ?? '').trim().toLowerCase();
  if (['perfect', 'good', 'fair'].includes(direct)) return direct;
  return parsePartCondition(item).conditionGrade;
}

/**
 * Applies top-bar marketplace filters (product type, condition grade,
 * price range, verified seller, and real photos) without mutating input.
 */
export function applyTopBarFilters(listings = [], filters = {}) {
  if (!Array.isArray(listings) || listings.length === 0) return [];

  const partType = normalizePartTypeFilter(filters.partType);
  const conditionGrade = normalizeConditionGradeFilter(filters.conditionGrade);
  const rawMin = normalizePriceBound(filters.minPrice);
  const rawMax = normalizePriceBound(filters.maxPrice);
  const minPrice = rawMin !== null && rawMax !== null && rawMin > rawMax ? rawMax : rawMin;
  const maxPrice = rawMin !== null && rawMax !== null && rawMin > rawMax ? rawMin : rawMax;
  const verifiedOnly = normalizeBooleanFilter(filters.verifiedOnly);
  const hasPhotosOnly = normalizeBooleanFilter(filters.hasPhotos);

  return listings.filter(item => {
    if (!item || typeof item !== 'object') return false;

    if (partType) {
      const itemType = resolveListingPartType(item);
      if (itemType !== partType && !(partType === 'used' && !item.partType && !item.part_type)) {
        return false;
      }
    }

    if (conditionGrade) {
      if (resolveListingPartType(item) !== 'used') return false;
      const itemGrade = resolveListingConditionGrade(item) || 'good';
      if (itemGrade !== conditionGrade) return false;
    }

    if (minPrice !== null || maxPrice !== null) {
      const price = Number(item.price);
      if (!Number.isFinite(price) || price <= 0) {
        // No-price («السعر عند التواصل») parts cannot match a price filter.
        return false;
      } else {
        if (minPrice !== null && price < minPrice) return false;
        if (maxPrice !== null && price > maxPrice) return false;
      }
    }

    if (verifiedOnly && !item.sellerIsVerified && !item.isVirtualDummy) {
      return false;
    }

    if (hasPhotosOnly && !hasUploadedProductPhoto(item) && !item.isVirtualDummy && !String(item.id || '').startsWith('dummy')) {
      return false;
    }

    return true;
  });
}

/**
 * Attaches `_distanceKm` when both `userLocation` and the listing's seller
 * coordinates exist in `sellerLocationsById`, then sorts listings according
 * to `sortBy` (`recommended` | `price_asc` | `price_desc` | `nearest`).
 */
export function sortAndEnrichListings(
  listings = [],
  {
    sortBy = 'recommended',
    userLocation = null,
    sellerLocationsById = {}
  } = {}
) {
  if (!Array.isArray(listings) || listings.length === 0) return [];

  const normalizedSort = normalizeSortOption(sortBy);
  const hasUserLocation = isValidCoordinatePair(userLocation);
  const locationsMap = sellerLocationsById && typeof sellerLocationsById === 'object' ? sellerLocationsById : {};

  const enriched = listings.map((item, idx) => {
    const apiCoord = item?.sellerId ? locationsMap[item.sellerId] : null;
    const sellerCoord = isValidCoordinatePair(apiCoord)
      ? apiCoord
      : resolveEgyptLocationCoordinates(item?.sellerLocation || item?.seller_location || '');
    const distanceKm = hasUserLocation && isValidCoordinatePair(sellerCoord)
      ? calculateDistanceKm(userLocation, sellerCoord)
      : null;
    return {
      ...item,
      _distanceKm: distanceKm,
      _sortOrderIndex: idx
    };
  });

  if (normalizedSort === 'price_asc') {
    enriched.sort((a, b) => {
      const pa = Number(a.price);
      const pb = Number(b.price);
      const va = Number.isFinite(pa) && pa > 0 ? pa : Number.POSITIVE_INFINITY;
      const vb = Number.isFinite(pb) && pb > 0 ? pb : Number.POSITIVE_INFINITY;
      if (va !== vb) return va - vb;
      return a._sortOrderIndex - b._sortOrderIndex;
    });
  } else if (normalizedSort === 'price_desc') {
    enriched.sort((a, b) => {
      const pa = Number(a.price);
      const pb = Number(b.price);
      const va = Number.isFinite(pa) && pa > 0 ? pa : -1;
      const vb = Number.isFinite(pb) && pb > 0 ? pb : -1;
      if (va !== vb) return vb - va;
      return a._sortOrderIndex - b._sortOrderIndex;
    });
  } else if (normalizedSort === 'nearest' && hasUserLocation) {
    enriched.sort((a, b) => {
      const da = Number.isFinite(a._distanceKm) ? a._distanceKm : Number.POSITIVE_INFINITY;
      const db = Number.isFinite(b._distanceKm) ? b._distanceKm : Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;
      return a._sortOrderIndex - b._sortOrderIndex;
    });
  }

  return enriched.map(({ _sortOrderIndex, ...rest }) => rest);
}
