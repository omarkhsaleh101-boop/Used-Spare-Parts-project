// Pure listing-page query helpers: filter normalization, top-bar filtering,
// facet counts and sorting over slim candidate rows. The network layer in
// listing-data.js narrows candidates in PostgREST first, then these helpers
// verify the predicates PostgREST cannot express exactly (year ranges,
// compatible position sets, CC sensitivity, forgiving text search) before
// only the rendered page of full cards is fetched.

import { hasUploadedProductPhoto } from '../../shared/ui/part-placeholders.js';
import { EGYPT_AREA_COORDINATES } from '../seller/seller-location-map.js';
import {
  applyTopBarFilters,
  normalizeBooleanFilter,
  normalizeConditionGradeFilter,
  normalizePartTypeFilter,
  normalizePriceBound,
  normalizeSortOption,
  resolveListingConditionGrade,
  resolveListingPartType,
  sortAndEnrichListings
} from './listing-top-filters.js';

export {
  LISTING_SORT_OPTIONS,
  normalizeBooleanFilter as normalizeListingBoolean,
  normalizeConditionGradeFilter as normalizeListingConditionGrade,
  normalizePartTypeFilter as normalizeListingPartType,
  normalizePriceBound as normalizeListingPriceBound,
  normalizeSortOption as normalizeListingSort,
  resolveListingConditionGrade,
  resolveListingPartType,
  sortAndEnrichListings as sortListingCandidates
} from './listing-top-filters.js';

export const LISTING_PAGE_SIZE = 24;
export const LISTING_PAGE_SIZE_OPTIONS = Object.freeze([24, 48, 96]);
export function normalizeListingYear(raw) {
  const text = String(raw ?? '').trim();
  if (!/^\d{4}$/.test(text)) return '';
  const year = Number(text);
  return year >= 1900 && year <= 2099 ? text : '';
}

export function normalizeListingFilters(filters = {}) {
  const partType = normalizePartTypeFilter(filters.partType ?? filters.part_type);
  let yearFrom = normalizeListingYear(filters.yearFrom ?? filters.year_from);
  let yearTo = normalizeListingYear(filters.yearTo ?? filters.year_to);
  if (yearFrom && yearTo && Number(yearFrom) > Number(yearTo)) {
    [yearFrom, yearTo] = [yearTo, yearFrom];
  }
  const rawMin = normalizePriceBound(filters.minPrice ?? filters.min_price);
  const rawMax = normalizePriceBound(filters.maxPrice ?? filters.max_price);
  return {
    queryText: String(filters.queryText ?? filters.q ?? '').trim(),
    make: String(filters.make || '').trim(),
    model: String(filters.model || '').trim(),
    year: normalizeListingYear(filters.year),
    yearFrom,
    yearTo,
    engineCC: String(filters.engineCC ?? filters.engine_cc ?? '').trim(),
    category: String(filters.category || '').trim(),
    part: String(filters.part || '').trim(),
    position: String(filters.position || '').trim(),
    sort: normalizeSortOption(filters.sort),
    partType,
    minPrice: rawMin !== null && rawMax !== null && rawMin > rawMax ? rawMax : rawMin,
    maxPrice: rawMin !== null && rawMax !== null && rawMin > rawMax ? rawMin : rawMax,
    conditionGrade: partType === 'new'
      ? ''
      : normalizeConditionGradeFilter(filters.conditionGrade ?? filters.condition_grade),
    seller: String(filters.seller || '').trim(),
    governorate: String(filters.governorate || '').trim(),
    verifiedOnly: normalizeBooleanFilter(filters.verifiedOnly ?? filters.verified),
    hasPhotos: normalizeBooleanFilter(filters.hasPhotos ?? filters.photos),
    favouritesOnly: normalizeBooleanFilter(filters.favouritesOnly ?? filters.favourites),
    fitsMyCar: normalizeBooleanFilter(filters.fitsMyCar ?? filters.myCar)
  };
}

function normalizeLocationText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

export const LISTING_GOVERNORATES = Object.freeze(
  EGYPT_AREA_COORDINATES
    .filter(area => area.group === 'governorate')
    .map(area => Object.freeze({
      id: area.id,
      ar: area.ar.replace(/\s*\([^)]*\)\s*$/, '').trim(),
      en: area.en.replace(/\s*\([^)]*\)\s*$/, '').trim(),
      keywords: area.keywords || []
    }))
);

const GOVERNORATE_BY_ID = new Map(LISTING_GOVERNORATES.map(gov => [gov.id, gov]));

/** Governorate id for a listing, from real seller/listing location text. */
export function resolveListingGovernorateId(item = {}, sellerDirectory = {}) {
  const sellerId = String(item?.sellerId ?? item?.seller_id ?? '').trim();
  const directoryEntry = sellerId ? sellerDirectory?.[sellerId] : null;
  const texts = [
    item?.sellerGovernorate,
    directoryEntry?.governorate,
    item?.sellerArea,
    directoryEntry?.area,
    item?.sellerLocation,
    item?.seller_location,
    directoryEntry?.location,
    directoryEntry?.address
  ].map(normalizeLocationText).filter(Boolean);
  if (texts.length === 0) return '';

  // Exact governorate names first (القاهرة/الجيزة are the stored values),
  // then district/city keywords (المعادي -> Cairo, المنصورة -> Dakahlia...).
  for (const gov of LISTING_GOVERNORATES) {
    const names = [gov.ar, gov.en].map(normalizeLocationText).filter(Boolean);
    if (texts.some(text => names.some(name => text === name || text.startsWith(`${name} `) || text.startsWith(`${name}،`)))) {
      return gov.id;
    }
  }
  for (const area of EGYPT_AREA_COORDINATES) {
    const keywords = (area.keywords || []).map(normalizeLocationText).filter(Boolean);
    if (!keywords.some(keyword => texts.some(text => text.includes(keyword)))) continue;
    if (area.group === 'governorate') return area.id;
    // Greater-Cairo districts belong to Cairo or Giza.
    const districtText = normalizeLocationText(`${area.ar} ${area.en} ${(area.keywords || []).join(' ')}`);
    return /جيزه|giza|فيصل|هرم|اكتوبر|زايد|مهندسين|دقي|عجوزه|امبابه|بولاق/.test(districtText) ? 'giza' : 'cairo';
  }
  return '';
}

export function listingMatchesGovernorate(item, governorateId, sellerDirectory = {}) {
  const wanted = String(governorateId || '').trim();
  if (!wanted) return true;
  if (!GOVERNORATE_BY_ID.has(wanted)) return false;
  return resolveListingGovernorateId(item, sellerDirectory) === wanted;
}

export function applyListingTopFilters(listings = [], filters = {}, { sellerDirectory = {}, favouriteIds = null } = {}) {
  return applyTopBarFilters(listings, normalizeListingFilters(filters), {
    favouriteIds,
    matchesGovernorate: (item, governorateId) => listingMatchesGovernorate(item, governorateId, sellerDirectory)
  });
}

/**
 * Facet counts over the base pool (structured search applied, top-bar
 * filters excluded) so each option shows how many parts it would yield.
 */
export function computeListingFacets(listings = [], { sellerDirectory = {}, favouriteIds = null } = {}) {
  const favourites = favouriteIds instanceof Set
    ? favouriteIds
    : (Array.isArray(favouriteIds) ? new Set(favouriteIds.map(String)) : new Set());
  const facets = {
    total: 0,
    partType: { used: 0, new: 0 },
    conditionGrade: { perfect: 0, good: 0, fair: 0 },
    governorate: {},
    seller: {},
    verified: 0,
    photos: 0,
    favourites: 0,
    category: {}
  };
  for (const item of Array.isArray(listings) ? listings : []) {
    if (!item || typeof item !== 'object') continue;
    facets.total += 1;
    const type = resolveListingPartType(item);
    if (type === 'used' || type === 'new') facets.partType[type] += 1;
    if (type === 'used') {
      const grade = resolveListingConditionGrade(item) || 'good';
      if (facets.conditionGrade[grade] !== undefined) facets.conditionGrade[grade] += 1;
    }
    const govId = resolveListingGovernorateId(item, sellerDirectory);
    if (govId) facets.governorate[govId] = (facets.governorate[govId] || 0) + 1;
    const sellerId = String(item.sellerId ?? item.seller_id ?? '').trim();
    const sellerName = String(item.sellerName ?? item.seller_name ?? '').trim();
    const sellerKey = sellerId || (sellerName ? `name:${sellerName}` : '');
    if (sellerKey) {
      const entry = facets.seller[sellerKey] || { key: sellerKey, name: sellerName, count: 0 };
      entry.count += 1;
      if (!entry.name && sellerName) entry.name = sellerName;
      facets.seller[sellerKey] = entry;
    }
    if (item.sellerIsVerified) facets.verified += 1;
    if (hasUploadedProductPhoto(item)) facets.photos += 1;
    if (favourites.has(String(item.id))) facets.favourites += 1;
    const category = String(item.category || '').trim();
    if (category) facets.category[category] = (facets.category[category] || 0) + 1;
  }
  return facets;
}

/** Escapes a term for a PostgREST ilike pattern inside an or() clause. */
export function escapePostgrestIlikeTerm(term) {
  return String(term ?? '')
    .replace(/[,()*"\\%]/g, ' ')
    .replace(/_/g, '\\_')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Builds `field.ilike."%term%",...` for an or() group: any field matching
 * any term. Returns '' when nothing usable remains.
 */
export function buildPostgrestContainsOrClause(fields = [], terms = [], { exact = false } = {}) {
  const safeFields = (Array.isArray(fields) ? fields : [])
    .map(field => String(field || '').replace(/[^a-z_]/gi, ''))
    .filter(Boolean);
  const seen = new Set();
  const clauses = [];
  for (const rawTerm of Array.isArray(terms) ? terms : []) {
    const term = escapePostgrestIlikeTerm(rawTerm);
    if (!term) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const pattern = exact ? term : `%${term}%`;
    for (const field of safeFields) {
      clauses.push(`${field}.ilike."${pattern.replace(/"/g, '\\"')}"`);
    }
    if (clauses.length >= 240) break;
  }
  return clauses.join(',');
}
