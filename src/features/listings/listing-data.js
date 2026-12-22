// Listing-page data layer: server-narrowed candidate query + exact
// verification + one page of full cards.
//
// Approach (documented for the PR): PostgREST does the heavy narrowing —
// status/availability, make/model variants, category/subcategory, position
// (exact + compatible sets), part type / condition grade, price bounds,
// seller, favourites ids, verified seller, photo presence, and for free
// text an OR of exact/synonym/orthographic/typo candidate terms per token
// (bounded, from parts-search). Slim candidate rows (no seller phone or
// contact, no description) are then verified with the exact existing
// matcher for the predicates PostgREST cannot express: forgiving
// synonym/fuzzy search, year ranges/lists, CC sensitivity, compatible-set
// tiers, reserved inventory, governorate text and fits-my-car. The total
// is therefore exact (never silently truncated: candidate batches are
// ranged until exhausted), and only the rendered page (24 by default) of
// full card rows is fetched afterwards.

import { apiUrl } from '../../shared/lib/api-client.js';
import { DEFAULT_TIMEOUTS, withTimeout } from '../../shared/lib/network-guards.js';
import { fetchListingCardsByIds, isListingVisibleOnMarketplace, mapListingRowToClient } from './listings-api.js';
import { supabase } from '../auth/auth-api.js';
import {
  buildSearchCandidatePlan,
  extractSearchIntent,
  filterParts
} from './parts-search.js';
import {
  getCategoryRecord,
  getCompatibleSetPositions,
  getPartRecord,
  resolveLegacyCategoryAndPart
} from '../../shared/lib/product-categories.js';
import {
  getMakeQueryVariants,
  getModelQueryVariants
} from './vehicle-catalog.js';
import { listingFitsSavedCar, normalizeSavedCar } from '../visual-finder/saved-car.js';
import { augmentListingsWithDummyCatalog, isDummyCatalogEnabled } from './dummy-catalog.js';
import {
  LISTING_PAGE_SIZE,
  applyListingTopFilters,
  buildPostgrestContainsOrClause,
  computeListingFacets,
  normalizeListingFilters,
  sortListingCandidates
} from './listing-query.js';

const CANDIDATE_BATCH_SIZE = 500;
const CANDIDATE_SELECT_TIERS = [
  `id, seller_id, seller_name, seller_location, part_name, part_number, make, model, year,
   status, engine_cc, category, subcategory, position, part_type, condition_grade, condition,
   price, quantity, reserved_quantity, track_inventory, is_available, photo_urls,
   warranty_days, last_verified_date, created_at, updated_at,
   seller_profile:seller_profiles!seller_profile_id ( store_name, address, governorate, area, track_inventory, is_verified )`,
  `id, seller_id, seller_name, seller_location, part_name, part_number, make, model, year,
   status, engine_cc, category, subcategory, position, condition,
   price, quantity, reserved_quantity, track_inventory, is_available, photo_urls,
   warranty_days, last_verified_date, created_at,
   seller_profile:seller_profiles!seller_profile_id ( store_name, address, governorate, area, track_inventory )`,
  `id, seller_id, seller_name, seller_location, part_name, make, model, year,
   category, subcategory, position, condition, price, quantity, status, is_available,
   photo_urls, warranty_days, created_at`
];

const CANDIDATE_CACHE_TTL_MS = 60_000;
const UNFILTERED_FILTER_KEY = JSON.stringify(normalizeListingFilters({}));

let sellerDirectoryCache = null;
let sellerDirectoryPromise = null;
let candidateRowsCache = new Map();
let cardByIdCache = new Map();

function isFreshCacheEntry(entry) {
  return Boolean(entry && (Date.now() - entry.at) < CANDIDATE_CACHE_TTL_MS);
}

function getCandidateCacheKey(filters, { favouriteIds = [], savedCar = null } = {}) {
  const favPart = filters.favouritesOnly
    ? [...(Array.isArray(favouriteIds) ? favouriteIds : [])].map(String).sort().join(',')
    : '';
  const carPart = savedCar ? `${savedCar.make || ''}|${savedCar.model || ''}|${savedCar.year || ''}` : '';
  return `${JSON.stringify(filters)}::fav=${favPart}::car=${carPart}`;
}

/** Verified-seller directory (ratings/governorate) from /api/sellers. */
export async function fetchSellerDirectory({ forceRefresh = false } = {}) {
  if (!forceRefresh && sellerDirectoryCache) return sellerDirectoryCache;
  if (!forceRefresh && sellerDirectoryPromise) return sellerDirectoryPromise;
  sellerDirectoryPromise = (async () => {
    try {
      const response = await withTimeout(
        () => fetch(apiUrl('/api/sellers'), { headers: { Accept: 'application/json' } }),
        { timeoutMs: 8000, operationName: 'listing:seller-directory' }
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      const rows = Array.isArray(payload) ? payload : (payload?.sellers || []);
      const directory = {};
      for (const row of rows) {
        const id = String(row?.id || '').trim();
        if (!id) continue;
        directory[id] = {
          id,
          storeName: row.storeName || row.store_name || row.sellerName || '',
          governorate: row.governorate || '',
          area: row.area || '',
          location: row.location || '',
          address: row.address || '',
          isVerified: row.isVerified !== false,
          ratingSummary: row.ratingSummary || null
        };
      }
      sellerDirectoryCache = directory;
      return directory;
    } catch {
      return sellerDirectoryCache || {};
    } finally {
      sellerDirectoryPromise = null;
    }
  })();
  return sellerDirectoryPromise;
}

function taxonomyTerms(filters) {
  const resolved = resolveLegacyCategoryAndPart(filters.category, filters.part, filters.position);
  const categoryRecord = getCategoryRecord(resolved.category || filters.category);
  const partRecord = getPartRecord(resolved.subcategory || filters.part, resolved.category || filters.category);
  const categoryTerms = categoryRecord
    ? [categoryRecord.id, categoryRecord.name_ar, categoryRecord.name_en, ...(categoryRecord.aliases || [])]
    : (filters.category ? [filters.category] : []);
  const partTerms = partRecord
    ? [partRecord.id, partRecord.name_ar, partRecord.name_en, ...(partRecord.aliases || [])]
    : (filters.part ? [filters.part] : []);
  const positionValues = new Set();
  const targetPosition = resolved.position || filters.position;
  if (targetPosition) {
    positionValues.add(targetPosition);
    const positionType = resolved.positionType || partRecord?.position_type || '';
    for (const compatible of getCompatibleSetPositions(positionType, targetPosition)) {
      positionValues.add(compatible);
    }
  }
  return { resolved, categoryTerms, partTerms, positionValues: [...positionValues] };
}

function applyCandidateFilters(query, filters, { favouriteIds = [], savedCar = null } = {}) {
  let q = query.eq('status', 'approved').eq('is_available', true);

  const effectiveMake = filters.make || (filters.fitsMyCar ? savedCar?.make || '' : '');
  const effectiveModel = filters.model || (filters.fitsMyCar ? savedCar?.model || '' : '');
  if (effectiveMake) {
    const clause = buildPostgrestContainsOrClause(['make'], getMakeQueryVariants(effectiveMake), { exact: true });
    if (clause) q = q.or(clause);
  }
  if (effectiveModel) {
    const clause = buildPostgrestContainsOrClause(['model'], getModelQueryVariants(effectiveMake, effectiveModel), { exact: true });
    if (clause) q = q.or(clause);
  }

  const { categoryTerms, partTerms, positionValues } = taxonomyTerms(filters);
  if (categoryTerms.length) {
    const clause = buildPostgrestContainsOrClause(['category'], categoryTerms, { exact: true });
    if (clause) q = q.or(clause);
  }
  if (partTerms.length) {
    // Legacy rows may carry the part only in part_name.
    const clause = buildPostgrestContainsOrClause(['subcategory', 'part_name'], partTerms);
    if (clause) q = q.or(clause);
  }
  if (positionValues.length) {
    q = q.in('position', positionValues);
  }
  if (filters.partType) q = q.eq('part_type', filters.partType);
  if (filters.conditionGrade) q = q.eq('condition_grade', filters.conditionGrade);
  if (filters.minPrice !== null) q = q.gte('price', filters.minPrice);
  if (filters.maxPrice !== null) q = q.lte('price', filters.maxPrice);
  if (filters.seller && !filters.seller.startsWith('name:')) q = q.eq('seller_id', filters.seller);
  if (filters.seller.startsWith('name:')) q = q.eq('seller_name', filters.seller.slice(5));
  if (filters.favouritesOnly) {
    const ids = (Array.isArray(favouriteIds) ? favouriteIds : []).map(String).filter(Boolean);
    q = q.in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
  }
  if (filters.hasPhotos) q = q.not('photo_urls', 'is', null);
  if (filters.verifiedOnly) q = q.eq('seller_profile.is_verified', true);

  // Free text: one OR group per token (exact/synonym/orthographic/typo
  // variants) across the searchable text columns; exact matcher verifies.
  const plan = buildSearchCandidatePlan(filters.queryText);
  for (const { variants } of plan.tokens) {
    const clause = buildPostgrestContainsOrClause(
      ['part_name', 'part_number', 'subcategory', 'category', 'make', 'model'],
      variants
    );
    if (clause) q = q.or(clause);
  }
  return q;
}

async function fetchCandidateRows(filters, options, { maxRows = Infinity } = {}) {
  let lastError = null;
  for (const selectClause of CANDIDATE_SELECT_TIERS) {
    const rows = [];
    let tierFailed = false;
    for (let from = 0; ; from += CANDIDATE_BATCH_SIZE) {
      const query = applyCandidateFilters(
        supabase.from('listings').select(selectClause),
        filters,
        options
      )
        .order('created_at', { ascending: false })
        .range(from, from + CANDIDATE_BATCH_SIZE - 1);
      const { data, error, count } = await withTimeout(
        () => query,
        { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, operationName: 'listing:candidates' }
      ).catch(err => ({ data: null, error: err, count: null }));
      if (error) {
        lastError = error;
        tierFailed = true;
        break;
      }
      const batch = Array.isArray(data) ? data : [];
      rows.push(...batch);
      if (rows.length >= maxRows) return { rows: rows.slice(0, maxRows), serverCount: null };
      if (batch.length < CANDIDATE_BATCH_SIZE) {
        return { rows, serverCount: Number.isFinite(count) ? count : null };
      }
    }
    if (!tierFailed) return { rows, serverCount: null };
    const code = String(lastError?.code || '');
    const message = String(lastError?.message || '').toLowerCase();
    const schemaGap = code === '42703' || code === 'PGRST204' || code === 'PGRST200'
      || message.includes('column') || message.includes('relationship');
    if (!schemaGap) throw lastError;
    // Optional column/relationship missing on this deployment: try the
    // slimmer tier; exact verification still runs on whatever fields exist.
  }
  if (lastError) throw lastError;
  return { rows: [], serverCount: 0 };
}

async function relatedPool(base, total, sellerDirectory) {
  if (total > 0) return base.slice(0, 60);
  // Zero results: bounded newest-first pool so did-you-mean / related
  // listings still work without downloading the whole catalog.
  try {
    const { rows } = await fetchCandidateRows(normalizeListingFilters({}), {}, { maxRows: 120 });
    return enrichWithDirectory(
      rows.map(row => mapListingRowToClient(row)).filter(item => isListingVisibleOnMarketplace(item)),
      sellerDirectory
    ).slice(0, 60);
  } catch {
    return base.slice(0, 60);
  }
}

function enrichWithDirectory(items, sellerDirectory) {
  return items.map(item => {
    const entry = item.sellerId ? sellerDirectory[item.sellerId] : null;
    if (!entry) return item;
    return {
      ...item,
      sellerGovernorate: item.sellerGovernorate || entry.governorate || '',
      sellerArea: item.sellerArea || entry.area || '',
      sellerLocation: item.sellerLocation || entry.location || '',
      sellerRatingSummary: entry.ratingSummary || item.sellerRatingSummary || null
    };
  });
}

/**
 * Fetches one exact page of listings for the listing page.
 * Returns { items, total, page, perPage, totalPages, facets, baseTotal,
 *           candidateCount, relatedCandidates, intent }.
 */
export async function fetchListingPage(rawFilters = {}, {
  page = 1,
  perPage = LISTING_PAGE_SIZE,
  favouriteIds = [],
  savedCar = null,
  userLocation = null,
  sellerLocationsById = {},
  forceRefresh = false
} = {}) {
  const filters = normalizeListingFilters(rawFilters);
  const safePerPage = [10, 24, 25, 48, 50, 96, 100].includes(Number(perPage)) ? Number(perPage) : LISTING_PAGE_SIZE;
  const car = filters.fitsMyCar ? normalizeSavedCar(savedCar) : null;

  if (forceRefresh) {
    candidateRowsCache.clear();
    cardByIdCache.clear();
  }

  const candidateKey = getCandidateCacheKey(filters, { favouriteIds, savedCar: car });
  const unfilteredEntry = !forceRefresh ? candidateRowsCache.get(UNFILTERED_FILTER_KEY) : null;
  const exactEntry = !forceRefresh ? candidateRowsCache.get(candidateKey) : null;
  const cachedCandidateRows = isFreshCacheEntry(exactEntry)
    ? exactEntry.rows
    : (isFreshCacheEntry(unfilteredEntry) ? unfilteredEntry.rows : null);

  const [sellerDirectory, candidateResult] = await Promise.all([
    fetchSellerDirectory({ forceRefresh }),
    cachedCandidateRows
      ? Promise.resolve({ rows: cachedCandidateRows, serverCount: null })
      : fetchCandidateRows(filters, { favouriteIds, savedCar: car }).then(result => {
          candidateRowsCache.set(candidateKey, { rows: result.rows, at: Date.now() });
          return result;
        })
  ]);

  const candidates = enrichWithDirectory(
    candidateResult.rows
      .map(row => mapListingRowToClient(row))
      .filter(item => isListingVisibleOnMarketplace(item)),
    sellerDirectory
  );

  // Exact structured + forgiving-text verification (existing matcher).
  let base = filterParts(candidates, {
    queryText: filters.queryText,
    make: filters.make,
    model: filters.model,
    year: filters.year,
    yearFrom: filters.yearFrom,
    yearTo: filters.yearTo,
    engineCC: filters.engineCC,
    category: filters.category,
    part: filters.part,
    position: filters.position
  });
  if (car) base = base.filter(item => listingFitsSavedCar(item, car));

  const facets = computeListingFacets(base, { sellerDirectory, favouriteIds });
  let matched = applyListingTopFilters(base, filters, { sellerDirectory, favouriteIds });

  // Explicit demo mode only (?demoCatalog=1): keep the old behaviour of
  // topping up structured searches with clearly-labelled demo listings.
  if (isDummyCatalogEnabled() && !filters.favouritesOnly) {
    matched = augmentListingsWithDummyCatalog(matched, {
      make: filters.make,
      model: filters.model,
      year: filters.year,
      category: filters.category,
      part: filters.part,
      queryText: filters.queryText
    });
  }

  // Exact position matches stay above compatible-set matches, and exact
  // engine-CC matches above universal-CC ones (previous page behaviour).
  const sortTier = items => sortListingCandidates(items, {
    sortBy: filters.sort,
    userLocation,
    sellerLocationsById
  });
  const sortByCcTier = items => {
    if (!filters.engineCC) return sortTier(items);
    const exactCc = items.filter(item => String(item.engineCC ?? item.engine_cc ?? '') === filters.engineCC);
    const universalCc = items.filter(item => String(item.engineCC ?? item.engine_cc ?? '') !== filters.engineCC);
    return [...sortTier(exactCc), ...sortTier(universalCc)];
  };
  const sorted = [
    ...sortByCcTier(matched.filter(item => !item._isCompatibleSetMatch)),
    ...sortByCcTier(matched.filter(item => item._isCompatibleSetMatch))
  ];

  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / safePerPage));
  const safePage = Math.min(Math.max(1, Number.parseInt(page, 10) || 1), totalPages);
  const pageSlice = sorted.slice((safePage - 1) * safePerPage, safePage * safePerPage);

  // Full cards only for the rendered page; demo rows already are cards.
  const realIds = pageSlice.filter(item => !item.isVirtualDummy).map(item => item.id);
  const allCardsCached = !forceRefresh && realIds.every(id => isFreshCacheEntry(cardByIdCache.get(String(id))));
  let cards = [];
  if (realIds.length) {
    if (allCardsCached) {
      cards = realIds.map(id => cardByIdCache.get(String(id)).card);
    } else {
      cards = await fetchListingCardsByIds(realIds);
      const now = Date.now();
      for (const card of cards) {
        if (card?.id != null) cardByIdCache.set(String(card.id), { card, at: now });
      }
    }
  }
  const cardById = new Map(cards.map(card => [String(card.id), card]));
  const items = enrichWithDirectory(
    pageSlice.map(item => {
      const card = cardById.get(String(item.id));
      return card ? { ...card, _distanceKm: item._distanceKm } : item;
    }),
    sellerDirectory
  );

  return {
    items,
    total,
    page: safePage,
    perPage: safePerPage,
    totalPages,
    facets,
    baseTotal: base.length,
    candidateCount: candidates.length,
    relatedCandidates: await relatedPool(base, total, sellerDirectory),
    intent: filters.queryText ? extractSearchIntent(filters.queryText, base) : null,
    sellerDirectory
  };
}
