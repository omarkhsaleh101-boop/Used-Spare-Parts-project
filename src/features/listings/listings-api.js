// Listings domain API extracted from supabase-client.js (Phase 5A).
// Public symbols are re-exported by the supabase-client.js barrel.
import { dedupeInFlight, extractVehicleOptions } from '../../shared/lib/client-cache.js';
import { MAX_IMAGE_DATA_URL_LENGTH, assertListingPayloadSize, validateImageFile } from '../../shared/lib/limits-and-guards.js';
import { uploadCompressedPhoto } from '../../shared/lib/media-storage.js';
import { DEFAULT_CONNECTION_LIMITS, DEFAULT_TIMEOUTS } from '../../shared/lib/network-guards.js';
import { POSITION_TYPES, getPartPositionType, normalizePositionValue } from '../../shared/lib/product-categories.js';
import { normalizeEngineCC } from '../../data/engineDisplacements.js';
import { parseOptionalPrice } from './optional-price.js';
import { formatPartConditionForStorage, parsePartCondition, validatePartCondition } from './part-condition.js';
import { getMakeQueryVariants, getModelQueryVariants, resolveCanonicalVehicle, resolvePartName } from './vehicle-catalog.js';
import { DEFAULT_WARRANTY_DAYS, formatWarrantyLabel, normalizeWarrantyDays } from './warranty-policy.js';
import { publishStatusForSeller, validateDraftForPublish } from '../seller/bulk-photo-listing.js';
import { normalizeSellerStockedVehicles } from '../seller/seller-specialties.js';
import { resolveEditedListingStatus } from '../seller/workshop-trade.js';
import { blobToDataUrl, compressImage, imageExtensionForType } from '../../shared/lib/image-compress.js';
import { getRealProductPhotos, prioritizeListingsWithUploadedPhotos } from '../../shared/ui/part-placeholders.js';
import { assessListingYears, listingYearError } from '../../lib/year-guard.js';
import { formatCompactYearField } from '../../shared/ui/year-field.js';
import { APPROVED_LISTINGS_TTL_MS, LISTING_PHOTOS_BUCKET, VEHICLE_OPTIONS_TTL_MS, auth, checkIsAdmin, clientCache, ensureSellerAuth, getAccessToken, isCacheEntryFresh, isUuid, listingWriteActionLimiter, loadDummyCatalog, loadFilterParts, mapSupabaseError, runDbOperation, supabase, writeApprovedListingsInvalidatedAt } from '../auth/auth-api.js';
import { setListingTradePrice, syncSellerProfileVehiclesFromListings } from '../seller/seller-api.js';

// Cache-invalidation key lives with the shared cache core in auth-api.js;
// re-exported here as part of the listings surface.
export { APPROVED_LISTINGS_INVALIDATED_AT_KEY } from '../auth/auth-api.js';

export function mapListingRowToClient(row) {
  if (!row) return null;
  const joinedSeller = Array.isArray(row.seller_profile)
    ? row.seller_profile[0]
    : (row.seller_profile || null);

  const photoUrls = Array.isArray(row.photo_urls) ? row.photo_urls : [];
  const sellerLocation = row.seller_location
    || joinedSeller?.address
    || [joinedSeller?.governorate, joinedSeller?.area].filter(Boolean).join('، ')
    || '';

  const sellerSpecialties = normalizeSellerStockedVehicles({
    stockedMakes: Array.isArray(joinedSeller?.stocked_makes) ? joinedSeller.stocked_makes : [],
    stockedModels: (joinedSeller?.stocked_models && typeof joinedSeller.stocked_models === 'object' && !Array.isArray(joinedSeller.stocked_models))
      ? joinedSeller.stocked_models
      : {}
  });

  const parsedCondition = parsePartCondition(row);

  return {
    id: row.id,
    sellerId: row.seller_id,
    sellerProfileId: row.seller_profile_id || null,
    externalKey: row.external_key || null,
    partName: row.part_name || '',
    partNumber: '', // OEM/part-number fields removed from the website (column kept in DB)
    tradePrice: row.trade_price === null || row.trade_price === undefined ? null : Number(row.trade_price) || null,
    make: row.make || '',
    model: row.model || '',
    year: row.year || '',
    engineCC: normalizeEngineCC(row.engine_cc ?? row.engineCC) || null,
    engine_cc: normalizeEngineCC(row.engine_cc ?? row.engineCC) || null,
    category: row.category || '',
    subcategory: row.subcategory || '',
    position: row.position || null,
    source: row.source || '',
    fitmentEvidence: row.fitment_evidence || '',
    condition: row.condition || '',
    partType: parsedCondition.partType,
    conditionGrade: parsedCondition.conditionGrade,
    manufacturerCountry: parsedCondition.manufacturerCountry,
    price: parseOptionalPrice(row.price).price,
    quantity: Number(row.quantity ?? 1),
    reservedQuantity: Number(row.reserved_quantity ?? 0),
    trackInventory: Boolean(row.track_inventory),
    warrantyDays: row.warranty_days === null || row.warranty_days === undefined || row.warranty_days === ''
      ? null
      : normalizeWarrantyDays(row.warranty_days, DEFAULT_WARRANTY_DAYS),
    photoUrls,
    shippingVideoUrl: row.shipping_video_url || row.inspection_video_url || row.video_url || '',
    shippingVideoDuration: row.shipping_video_duration || row.video_duration || '',
    deliveryTerms: row.delivery_terms || '',
    returnTerms: row.return_terms || '',
    sellerName: row.seller_name || joinedSeller?.store_name || joinedSeller?.seller_name || '',
    sellerStoreName: joinedSeller?.store_name || row.seller_name || '',
    sellerContact: row.seller_contact || joinedSeller?.phone || '',
    sellerLocation,
    sellerIsVerified: Boolean(joinedSeller?.is_verified),
    sellerGovernorate: joinedSeller?.governorate || '',
    sellerArea: joinedSeller?.area || '',
    sellerRatingSummary: row.seller_rating_summary || joinedSeller?.rating_summary || null,
    sellerStockedMakes: sellerSpecialties.stockedMakes,
    sellerStockedModels: sellerSpecialties.stockedModels,
    status: row.status || 'pending',
    rejectionReason: row.rejection_reason || '',
    isAvailable: row.is_available !== false,
    lastVerifiedDate: row.last_verified_date || '',
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

export function mapListingClientToRow(listingData = {}, sellerId = null) {
  const quantity = Math.max(0, Number.isFinite(Number(listingData.quantity)) ? Math.floor(Number(listingData.quantity)) : 1);
  const reservedQuantity = Math.max(0, Math.min(quantity, Number.isFinite(Number(listingData.reservedQuantity)) ? Math.floor(Number(listingData.reservedQuantity)) : 0));
  const price = parseOptionalPrice(listingData.price).price; // NULL = «السعر عند التواصل»
  const warrantyDays = Math.min(999, Math.max(0, Number.isFinite(Number(listingData.warrantyDays)) ? Math.floor(Number(listingData.warrantyDays)) : 14));
  const trackInventory = Boolean(listingData.trackInventory);
  const isAvailable = trackInventory ? (listingData.isAvailable !== false && quantity - reservedQuantity > 0) : listingData.isAvailable !== false;
  const photoUrls = Array.isArray(listingData.photoUrls) ? listingData.photoUrls.slice(0, 5) : [];

  const canonicalVehicle = resolveCanonicalVehicle(listingData.make, listingData.model, {
    year: listingData.year,
    inferGenerationFromYear: false
  });
  const normalizedMake = canonicalVehicle.makeEntry
    ? canonicalVehicle.makeSlug
    : String(listingData.make || '').trim().toLowerCase();
  const normalizedModel = (canonicalVehicle.modelEntry || canonicalVehicle.legacyFamily)
    ? canonicalVehicle.modelSlug
    : String(listingData.model || '').trim().toLowerCase();

  const hasStructuredCondition = listingData.partType !== undefined
    || listingData.part_type !== undefined
    || listingData.conditionGrade !== undefined
    || listingData.condition_grade !== undefined
    || listingData.manufacturerCountry !== undefined
    || listingData.manufacturer_country !== undefined;
  const hasAnyConditionText = Boolean(String(listingData.condition || '').trim());
  const parsedCondition = (hasStructuredCondition || hasAnyConditionText)
    ? parsePartCondition(listingData)
    : null;
  const resolvedConditionText = parsedCondition
    ? formatPartConditionForStorage(parsedCondition)
    : String(listingData.condition || '').trim();
  const persistedCondition = parsedCondition || parsePartCondition({});

  const compactYear = formatCompactYearField(listingData.year, { maxLength: 40 });
  const normalizedEngineCC = normalizeEngineCC(listingData.engineCC ?? listingData.engine_cc ?? '') || null;
  const normalizedCategory = String(listingData.category || '').trim();
  const normalizedSubcategory = String(listingData.subcategory || '').trim();
  const partPosType = getPartPositionType(normalizedSubcategory, normalizedCategory);
  const normalizedPosition = partPosType === POSITION_TYPES.NONE
    ? null
    : normalizePositionValue(listingData.position, partPosType);
  const resolvedPartName = resolvePartName(listingData.partName, {
    subcategory: normalizedSubcategory,
    category: normalizedCategory,
    position: normalizedPosition || '',
    make: normalizedMake,
    model: normalizedModel,
    year: compactYear,
    lang: 'ar'
  });

  const row = {
    seller_id: sellerId || listingData.sellerId,
    part_name: resolvedPartName,
    make: normalizedMake,
    model: normalizedModel,
    year: compactYear,
    engine_cc: normalizedEngineCC,
    category: normalizedCategory,
    subcategory: normalizedSubcategory,
    position: normalizedPosition,
    source: String(listingData.source || '').trim(),
    fitment_evidence: String(listingData.fitmentEvidence || '').trim(),
    condition: resolvedConditionText,
    part_type: persistedCondition.partType,
    condition_grade: persistedCondition.conditionGrade,
    manufacturer_country: persistedCondition.manufacturerCountry,
    price,
    quantity,
    reserved_quantity: reservedQuantity,
    track_inventory: trackInventory,
    warranty_days: warrantyDays,
    photo_urls: photoUrls,
    delivery_terms: String(listingData.deliveryTerms || '').trim(),
    return_terms: String(listingData.returnTerms || '').trim(),
    seller_name: String(listingData.sellerName || '').trim(),
    seller_contact: String(listingData.sellerContact || '').trim(),
    seller_location: String(listingData.sellerLocation || '').trim(),
    // Bulk-photo drafts stay drafts (never auto-published); everything
    // else enters moderation as pending, exactly as before.
    status: String(listingData.status || '').trim().toLowerCase() === 'draft' ? 'draft' : 'pending',
    is_available: String(listingData.status || '').trim().toLowerCase() === 'draft' ? false : isAvailable,
    last_verified_date: listingData.lastVerifiedDate || new Date().toISOString().split('T')[0]
  };

  if (listingData.id && isUuid(listingData.id)) {
    row.id = listingData.id.trim();
  }
  if (listingData.externalKey && String(listingData.externalKey).trim()) {
    row.external_key = String(listingData.externalKey).trim().slice(0, 128);
  }
  return row;
}

// ---------------------------------------------------------------------------
// Listings Queries, Joins & Mutations
// ---------------------------------------------------------------------------

export const INITIAL_APPROVED_LISTINGS = [];

export function getCachedVehicleOptions() {
  if (!isCacheEntryFresh('vehicle_options_cached_at')) {
    clientCache.remove('vehicle_options');
    clientCache.remove('vehicle_options_cached_at');
    return null;
  }
  return clientCache.get('vehicle_options');
}

export function invalidateApprovedListingsCache() {
  clientCache.remove('approved_listings');
  clientCache.remove('approved_listings_cached_at');
  clientCache.remove('vehicle_options');
  clientCache.remove('vehicle_options_cached_at');
  writeApprovedListingsInvalidatedAt(Date.now());
}

export function isListingAvailable(listing) {
  if (!listing || listing.isAvailable === false) return false;
  if (!listing.trackInventory) return true;
  return Number(listing.quantity ?? 1) - Number(listing.reservedQuantity || 0) > 0;
}

export function getAvailableListingQuantity(listing) {
  if (!listing || listing.isAvailable === false) return 0;
  if (!listing.trackInventory) return Math.max(1, Number(listing.quantity ?? 1) || 1);
  return Math.max(0, Number(listing.quantity ?? 1) - Number(listing.reservedQuantity || 0));
}

export function isListingVisibleOnMarketplace(listing) {
  if (!listing) return false;
  if (listing.isDemoListing === true) return true;
  if (String(listing.status || '').toLowerCase() !== 'approved') return false;
  return isListingAvailable(listing);
}

const LISTING_WITH_SELLER_SELECT = `
  *,
  seller_profile:seller_profiles (
    store_name,
    phone,
    address,
    governorate,
    area,
    track_inventory,
    is_verified
  )
`;

const LISTING_WITH_SELLER_VERIFIED_SELECT = LISTING_WITH_SELLER_SELECT;

const LISTING_WITH_SELLER_LEGACY_SELECT = `
  *,
  seller_profile:seller_profiles (
    store_name,
    phone,
    address,
    governorate,
    area,
    track_inventory
  )
`;

const LISTING_CARD_SELECT = `
  id,
  seller_id,
  seller_profile_id,
  part_name,
  make,
  model,
  year,
  engine_cc,
  category,
  subcategory,
  position,
  fitment_evidence,
  condition,
  part_type,
  condition_grade,
  manufacturer_country,
  price,
  quantity,
  reserved_quantity,
  track_inventory,
  warranty_days,
  photo_urls,
  seller_name,
  seller_location,
  status,
  is_available,
  last_verified_date,
  created_at,
  updated_at,
  seller_profile:seller_profiles (
    store_name,
    address,
    governorate,
    area,
    track_inventory,
    is_verified
  )
`;

const LISTING_CARD_VERIFIED_SELECT = `
  id,
  seller_id,
  seller_profile_id,
  part_name,
  make,
  model,
  year,
  category,
  subcategory,
  fitment_evidence,
  condition,
  price,
  quantity,
  reserved_quantity,
  track_inventory,
  warranty_days,
  photo_urls,
  seller_name,
  seller_location,
  status,
  is_available,
  last_verified_date,
  created_at,
  updated_at,
  seller_profile:seller_profiles (
    store_name,
    address,
    governorate,
    area,
    track_inventory,
    is_verified
  )
`;

const LISTING_CARD_LEGACY_SELECT = `
  id,
  seller_id,
  seller_profile_id,
  part_name,
  make,
  model,
  year,
  category,
  subcategory,
  fitment_evidence,
  condition,
  price,
  quantity,
  reserved_quantity,
  track_inventory,
  warranty_days,
  photo_urls,
  seller_name,
  seller_location,
  status,
  is_available,
  last_verified_date,
  created_at,
  updated_at,
  seller_profile:seller_profiles (
    store_name,
    address,
    governorate,
    area,
    track_inventory
  )
`;

const LISTING_SELECT_TIERS = Object.freeze({
  card: [LISTING_CARD_SELECT, LISTING_CARD_VERIFIED_SELECT, LISTING_CARD_LEGACY_SELECT],
  full: [LISTING_WITH_SELLER_VERIFIED_SELECT, LISTING_WITH_SELLER_LEGACY_SELECT]
});

const activeListingSelectTierByKind = {
  card: 0,
  full: 0
};

const ASCII_FILTER_TOKEN_RE = /^[a-z0-9][a-z0-9\s._-]{0,63}$/i;

export function isSchemaPendingError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return code === 'PGRST205' || code === '42P01' || code === 'PGRST202' || code === '42883' || msg.includes('schema cache');
}

export function isMissingVerifiedColumnError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  if (code === '42501' && (
    msg.includes('seller_profiles') ||
    msg.includes('is_verified') ||
    msg.includes('avatar_url') ||
    msg.includes('stocked_makes') ||
    msg.includes('stocked_models') ||
    msg.includes('stocked_vehicles')
  )) {
    return true;
  }
  return (code === '42703' || code === 'PGRST204') && (
    msg.includes('is_verified') ||
    msg.includes('avatar_url') ||
    msg.includes('stocked_makes') ||
    msg.includes('stocked_models') ||
    msg.includes('stocked_vehicles') ||
    msg.includes('part_type') ||
    msg.includes('condition_grade') ||
    msg.includes('manufacturer_country') ||
    msg.includes('position') ||
    msg.includes('engine_cc') ||
    msg.includes('assigned_seller_id') ||
    msg.includes('seller_response_status')
  );
}

export async function runListingSelectWithFallback(kind, executeWithSelect, { timeoutMs = DEFAULT_TIMEOUTS.dbReadMs, label = 'supabase:listings' } = {}) {
  const tierKey = LISTING_SELECT_TIERS[kind] ? kind : 'card';
  const tiers = LISTING_SELECT_TIERS[tierKey];
  const startIdx = Math.min(activeListingSelectTierByKind[tierKey] || 0, tiers.length - 1);
  let lastResult = { data: null, error: null };

  for (let tierIdx = startIdx; tierIdx < tiers.length; tierIdx += 1) {
    const tierLabel = tierIdx === 0 ? label : `${label}-tier-${tierIdx}`;
    lastResult = await runDbOperation(
      () => executeWithSelect(tiers[tierIdx]),
      { timeoutMs, label: tierLabel }
    );
    if (!lastResult.error) {
      activeListingSelectTierByKind[tierKey] = tierIdx;
      return lastResult;
    }
    if (!isMissingVerifiedColumnError(lastResult.error)) {
      return lastResult;
    }
    // Remember the highest supported tier for the remainder of this session so subsequent queries avoid extra round trips
    activeListingSelectTierByKind[tierKey] = Math.min(tierIdx + 1, tiers.length - 1);
  }

  return lastResult;
}

async function fetchAllApprovedListingsCached({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    if (isCacheEntryFresh('approved_listings_cached_at')) {
      const cached = clientCache.get('approved_listings');
      if (Array.isArray(cached)) {
        return cached;
      }
    } else {
      clientCache.remove('approved_listings');
      clientCache.remove('approved_listings_cached_at');
    }
  }

  return dedupeInFlight('approved-listings', async () => {
    const fetchStartedAt = Date.now();
    const pageSize = DEFAULT_CONNECTION_LIMITS.maxListingsQueryLimit;
    const { data, error } = await runListingSelectWithFallback(
      'card',
      (selectClause) => supabase
        .from('listings')
        .select(selectClause)
        .eq('status', 'approved')
        .eq('is_available', true)
        .order('created_at', { ascending: false })
        .limit(DEFAULT_CONNECTION_LIMITS.maxListingsQueryLimit),
      { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-approved-listings' }
    );

    if (error) {
      if (isSchemaPendingError(error)) {
        console.warn('Supabase schema 001_initial_schema.sql not yet applied; rendering demo listings fallback.');
        return INITIAL_APPROVED_LISTINGS;
      }
      throw mapSupabaseError(error, 'تعذر تحميل القطع المعتمدة.');
    }

    const firstBatch = Array.isArray(data) ? data : [];
    const rawRows = [...firstBatch];
    const seenIds = new Set(firstBatch.map((row) => row?.id).filter(Boolean));

    // Load remaining pages when the marketplace has more approved listings than a single batch
    if (firstBatch.length === pageSize) {
      const MAX_EXTRA_PAGES = 3; // Up to 4 total pages (2,000 approved listings)
      for (let pageIdx = 1; pageIdx <= MAX_EXTRA_PAGES; pageIdx += 1) {
        const rangeStart = pageIdx * pageSize;
        const rangeEnd = rangeStart + pageSize - 1;
        const { data: nextData, error: nextError } = await runListingSelectWithFallback(
          'card',
          (selectClause) => supabase
            .from('listings')
            .select(selectClause)
            .eq('status', 'approved')
            .eq('is_available', true)
            .order('created_at', { ascending: false })
            .range(rangeStart, rangeEnd),
          { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: `supabase:fetch-approved-listings:page-${pageIdx + 1}` }
        );
        if (nextError || !Array.isArray(nextData) || nextData.length === 0) break;
        for (const row of nextData) {
          if (row?.id && seenIds.has(row.id)) continue;
          if (row?.id) seenIds.add(row.id);
          rawRows.push(row);
        }
        if (nextData.length < pageSize) break;
      }
    }

    const mapped = prioritizeListingsWithUploadedPhotos(
      rawRows.map(mapListingRowToClient).filter(isListingVisibleOnMarketplace)
    );
    const result = rawRows.length === 0 ? INITIAL_APPROVED_LISTINGS : mapped;

    clientCache.set('approved_listings', result, APPROVED_LISTINGS_TTL_MS);
    clientCache.set('approved_listings_cached_at', fetchStartedAt, APPROVED_LISTINGS_TTL_MS);
    clientCache.set('vehicle_options', extractVehicleOptions(result), VEHICLE_OPTIONS_TTL_MS);
    clientCache.set('vehicle_options_cached_at', fetchStartedAt, VEHICLE_OPTIONS_TTL_MS);
    return result;
  });
}

export async function fetchAvailableVehicleOptions({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    if (isCacheEntryFresh('vehicle_options_cached_at')) {
      const cached = clientCache.get('vehicle_options');
      if (Array.isArray(cached) && cached.length > 0) {
        return cached;
      }
    } else {
      clientCache.remove('vehicle_options');
      clientCache.remove('vehicle_options_cached_at');
    }
  }

  return dedupeInFlight('vehicle-options', async () => {
    try {
      const listings = await fetchAllApprovedListingsCached({ forceRefresh });
      const options = extractVehicleOptions(listings);
      if (options.length > 0) {
        const now = Date.now();
        clientCache.set('vehicle_options', options, VEHICLE_OPTIONS_TTL_MS);
        clientCache.set('vehicle_options_cached_at', now, VEHICLE_OPTIONS_TTL_MS);
        return options;
      }
    } catch (listingsErr) {
      console.warn('Verified approved listings unavailable for vehicle options; falling back to RPC:', listingsErr?.message || listingsErr);
    }

    try {
      const { data, error } = await runDbOperation(
        () => supabase.rpc('get_available_vehicle_options'),
        { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-vehicle-options' }
      );
      if (!error && Array.isArray(data) && data.length > 0) {
        const options = extractVehicleOptions(data);
        if (options.length > 0) {
          clientCache.set('vehicle_options', options, VEHICLE_OPTIONS_TTL_MS);
          return options;
        }
      }
    } catch (rpcErr) {
      console.warn('get_available_vehicle_options RPC unavailable:', rpcErr?.message || rpcErr);
    }

    clientCache.set('vehicle_options', [], VEHICLE_OPTIONS_TTL_MS);
    return [];
  });
}

export function buildPostgrestIlikeOrFilter(column, variants = []) {
  const safeCol = String(column || '').replace(/[^a-z_]/gi, '');
  if (!safeCol || !Array.isArray(variants) || variants.length === 0) return '';
  const seen = new Set();
  const clauses = [];
  for (const variant of variants) {
    const clean = String(variant ?? '')
      .replace(/[,()*"\\%]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const escaped = clean.replace(/"/g, '\\"');
    clauses.push(`${safeCol}.ilike."${escaped}"`);
  }
  return clauses.join(',');
}

export async function fetchApprovedListings(filters = {}) {
  const forceRefresh = Boolean(filters?.forceRefresh);
  const rawMake = typeof filters?.make === 'string' ? filters.make.trim() : '';
  const rawModel = typeof filters?.model === 'string' ? filters.model.trim() : '';
  const rawCategory = typeof filters?.category === 'string' ? filters.category.trim() : '';
  const rawPart = typeof filters?.part === 'string' ? filters.part.trim() : '';
  const hasMakeFilter = Boolean(rawMake) && rawMake.toLowerCase() !== 'all';
  const hasModelFilter = Boolean(rawModel) && rawModel.toLowerCase() !== 'all';
  const hasCategoryFilter = Boolean(rawCategory) && rawCategory.toLowerCase() !== 'all';
  const hasPartFilter = Boolean(rawPart) && rawPart.toLowerCase() !== 'all';
  const hasSqlFilter = hasMakeFilter || hasCategoryFilter || hasPartFilter;

  if (!forceRefresh) {
    if (isCacheEntryFresh('approved_listings_cached_at')) {
      const cached = clientCache.get('approved_listings');
      const cacheMayBeTruncated = Array.isArray(cached) && cached.length >= DEFAULT_CONNECTION_LIMITS.maxListingsQueryLimit;
      if (Array.isArray(cached) && (!hasSqlFilter || !cacheMayBeTruncated)) {
        return (await loadFilterParts())(cached, filters);
      }
    } else {
      clientCache.remove('approved_listings');
      clientCache.remove('approved_listings_cached_at');
    }
  }

  const makeVariants = hasMakeFilter ? getMakeQueryVariants(rawMake) : [];
  const makeOrClause = makeVariants.length > 1 ? buildPostgrestIlikeOrFilter('make', makeVariants) : '';
  const modelOrClause = hasModelFilter ? buildPostgrestIlikeOrFilter('model', getModelQueryVariants(rawMake, rawModel)) : '';

  if (hasSqlFilter) {
    const cacheKey = `approved-listings-sql:${rawMake.toLowerCase() || '*'}:${modelOrClause ? rawModel.toLowerCase() : '*'}:${rawCategory.toLowerCase() || '*'}:${rawPart.toLowerCase() || '*'}`;
    const narrowed = await dedupeInFlight(cacheKey, async () => {
      const buildFilteredQuery = (selectClause) => {
        let query = supabase
          .from('listings')
          .select(selectClause)
          .eq('status', 'approved')
          .eq('is_available', true);
        if (hasMakeFilter) {
          if (makeOrClause) {
            query = query.or(makeOrClause);
          } else {
            query = query.ilike('make', rawMake);
          }
          if (modelOrClause) {
            query = query.or(modelOrClause);
          }
        }
        if (hasCategoryFilter) {
          query = query.eq('category', rawCategory);
        }
        if (hasPartFilter) {
          query = query.eq('subcategory', rawPart);
        }
        return query
          .order('created_at', { ascending: false })
          .limit(DEFAULT_CONNECTION_LIMITS.maxListingsQueryLimit);
      };

      const { data, error } = await runListingSelectWithFallback(
        'card',
        (selectClause) => buildFilteredQuery(selectClause),
        { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-filtered-approved-listings' }
      );

      if (error) {
        if (isSchemaPendingError(error)) {
          return INITIAL_APPROVED_LISTINGS;
        }
        throw mapSupabaseError(error, 'تعذر تحميل القطع المعتمدة.');
      }

      const mapped = prioritizeListingsWithUploadedPhotos(
        (data || []).map(mapListingRowToClient).filter(isListingVisibleOnMarketplace)
      );
      if (mapped.length > 0) {
        return mapped;
      }
      // If targeted query returned 0 rows, verify against demo listings only when the live catalog is empty
      const demoMatches = (await loadFilterParts())(INITIAL_APPROVED_LISTINGS, filters);
      if (demoMatches.length > 0) {
        const all = await fetchAllApprovedListingsCached({ forceRefresh });
        return all;
      }
      return [];
    });

    return (await loadFilterParts())(narrowed, filters);
  }

  const listings = await fetchAllApprovedListingsCached({ forceRefresh });
  return (await loadFilterParts())(listings, filters);
}

/**
 * Fetches only the requested listing cards (one rendered page) using the
 * slim card select: no seller phone/contact fields are transferred.
 * Input order is preserved; missing/non-visible rows are omitted.
 */
export async function fetchListingCardsByIds(ids = []) {
  const orderedIds = [...new Set((Array.isArray(ids) ? ids : []).map(id => String(id || '').trim()).filter(isUuid))];
  if (orderedIds.length === 0) return [];
  const { data, error } = await runListingSelectWithFallback(
    'card',
    (selectClause) => supabase
      .from('listings')
      .select(selectClause)
      .in('id', orderedIds)
      .eq('status', 'approved')
      .eq('is_available', true),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-listing-cards-page' }
  );
  if (error) {
    if (isSchemaPendingError(error)) return [];
    throw mapSupabaseError(error, 'تعذر تحميل القطع المعتمدة.');
  }
  const byId = new Map((data || []).map(row => [String(row.id), mapListingRowToClient(row)]));
  return orderedIds.map(id => byId.get(id)).filter(item => item && isListingVisibleOnMarketplace(item));
}

export async function fetchListingById(id) {
  if (!id) return null;
  if (isCacheEntryFresh('approved_listings_cached_at')) {
    const cachedApproved = clientCache.get('approved_listings');
    if (Array.isArray(cachedApproved)) {
      const cachedHit = cachedApproved.find(item => item.id === id);
      if (cachedHit) return cachedHit;
    }
  }

  if (!isUuid(id)) {
    const { getDummyListingById } = await loadDummyCatalog();
    const virtualDummy = getDummyListingById(id);
    if (virtualDummy) return virtualDummy;
    const demo = INITIAL_APPROVED_LISTINGS.find(item => item.id === id);
    return demo || null;
  }

  const { data, error } = await runListingSelectWithFallback(
    'full',
    (selectClause) => supabase
      .from('listings')
      .select(selectClause)
      .eq('id', id)
      .maybeSingle(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-listing-by-id' }
  );

  if (error) {
    throw mapSupabaseError(error, 'تعذر تحميل تفاصيل القطعة.');
  }
  if (data) {
    return mapListingRowToClient(data);
  }
  const demo = INITIAL_APPROVED_LISTINGS.find(item => item.id === id);
  return demo || null;
}

export async function fetchSellerListings(sellerId, isAdmin = false) {
  if (!sellerId && !isAdmin) return [];
  const buildSellerQuery = (selectClause) => {
    let query = supabase
      .from('listings')
      .select(selectClause)
      .order('created_at', { ascending: false })
      .limit(DEFAULT_CONNECTION_LIMITS.maxListingsQueryLimit);
    if (!isAdmin) {
      query = query.eq('seller_id', sellerId);
    }
    return query;
  };

  const { data, error } = await runListingSelectWithFallback(
    'full',
    (selectClause) => buildSellerQuery(selectClause),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-seller-listings' }
  );

  if (error) {
    throw mapSupabaseError(error, 'تعذر تحميل مخزن القطع من Supabase.');
  }
  return (data || []).map(mapListingRowToClient);
}

export function generateProductUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function buildListingDocument(listingData, sellerId) {
  const requestedId = String(listingData?.id ?? listingData?.productId ?? '').trim();
  const explicitUuid = isUuid(requestedId) ? requestedId : null;
  const externalKey = !explicitUuid && requestedId ? requestedId.slice(0, 128) : (listingData?.externalKey || null);
  const id = explicitUuid || generateProductUuid();

  // Year guard: block years outside the model generation / future years
  // at the source. Drafts may hold AI-suggested years for seller review;
  // publishDraftListing re-validates before anything goes live.
  if (String(listingData?.status || '').toLowerCase() !== 'draft') {
    const yearCheck = assessListingYears({
      make: listingData?.make, model: listingData?.model, year: listingData?.year
    });
    if (!yearCheck.ok && yearCheck.years.length) throw new Error(yearCheck.error);
  }

  const row = mapListingClientToRow({ ...listingData, id, externalKey }, sellerId);
  assertListingPayloadSize(row);

  return { id, externalKey, row };
}

function isMissingPartConditionColumnError(error) {
  const code = String(error?.code || '').trim();
  const message = String(error?.message || '').toLowerCase();
  return code === '42703' || code === 'PGRST204'
    || message.includes('part_type')
    || message.includes('condition_grade')
    || message.includes('manufacturer_country')
    || message.includes('position')
    || message.includes('engine_cc');
}

function stripOptionalPartConditionColumns(payload) {
  const clean = { ...payload };
  delete clean.part_type;
  delete clean.condition_grade;
  delete clean.manufacturer_country;
  delete clean.position;
  delete clean.engine_cc;
  return clean;
}

export async function createListing(listingData) {
  const rate = listingWriteActionLimiter.check('create-listing');
  if (!rate.allowed) {
    throw new Error('تم إضافة إعلانات كثيرة خلال وقت قصير. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.');
  }
  const seller = await ensureSellerAuth();
  const { row } = buildListingDocument(listingData, seller.uid);
  const parsedCond = parsePartCondition(listingData);
  const enrichedRow = {
    ...row,
    part_type: parsedCond.partType,
    condition_grade: parsedCond.conditionGrade,
    manufacturer_country: parsedCond.manufacturerCountry
  };

  let { data, error } = await runListingSelectWithFallback(
    'full',
    (selectClause) => supabase.from('listings').insert(enrichedRow).select(selectClause).single(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:create-listing' }
  );
  if (error && isMissingPartConditionColumnError(error)) {
    ({ data, error } = await runListingSelectWithFallback(
      'full',
      (selectClause) => supabase.from('listings').insert(stripOptionalPartConditionColumns(enrichedRow)).select(selectClause).single(),
      { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:create-listing-compat' }
    ));
  }
  if (error) {
    throw mapSupabaseError(error, 'تعذر حفظ القطعة.');
  }

  if (listingData.tradePrice !== undefined && listingData.tradePrice !== null && listingData.tradePrice !== '') {
    await setListingTradePrice(data.id, listingData.tradePrice).catch((err) => {
      console.warn('Trade price not saved:', err?.message || err);
    });
  }
  invalidateApprovedListingsCache();
  void syncSellerProfileVehiclesFromListings(seller.uid);
  return data.id;
}

export async function batchImportListings(listingsArray) {
  const rate = listingWriteActionLimiter.check('batch-import');
  if (!rate.allowed) {
    throw new Error('تم تنفيذ عمليات استيراد كثيرة خلال وقت قصير. يرجى الانتظار قليلاً.');
  }
  const seller = await ensureSellerAuth();
  const sellerId = seller.uid;

  const CHUNK_SIZE = 500;
  const imported = [];
  const failedRows = [];

  for (let i = 0; i < listingsArray.length; i += CHUNK_SIZE) {
    const chunk = listingsArray.slice(i, i + CHUNK_SIZE);
    const uuidRows = [];
    const externalKeyRows = [];

    for (let j = 0; j < chunk.length; j += 1) {
      try {
        const built = buildListingDocument(chunk[j], sellerId);
        if (built.externalKey) {
          // Upsert by (seller_id, external_key) so re-importing the same CSV ID updates cleanly
          const { id: _generatedId, ...rowWithoutId } = built.row;
          externalKeyRows.push({ id: built.id, item: chunk[j], row: rowWithoutId });
        } else {
          uuidRows.push({ id: built.id, item: chunk[j], row: built.row });
        }
      } catch (err) {
        failedRows.push({ item: chunk[j], error: err?.message || 'بيانات الصف غير صالحة.' });
      }
    }

    if (uuidRows.length > 0) {
      let { error } = await runDbOperation(
        () => supabase.from('listings').upsert(uuidRows.map(e => e.row), { onConflict: 'id' }),
        { timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs, label: 'supabase:batch-upsert-uuid' }
      );
      if (error && isMissingPartConditionColumnError(error)) {
        ({ error } = await runDbOperation(
          () => supabase.from('listings').upsert(uuidRows.map(e => stripOptionalPartConditionColumns(e.row)), { onConflict: 'id' }),
          { timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs, label: 'supabase:batch-upsert-uuid-compat' }
        ));
      }
      if (!error) {
        for (const entry of uuidRows) {
          imported.push(mapListingRowToClient(entry.row));
        }
      } else {
        const results = await Promise.all(
          uuidRows.map(async entry => {
            try {
              let { error: rowErr } = await runDbOperation(
                () => supabase.from('listings').upsert(entry.row, { onConflict: 'id' }),
                { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:batch-row-uuid' }
              );
              if (rowErr && isMissingPartConditionColumnError(rowErr)) {
                ({ error: rowErr } = await runDbOperation(
                  () => supabase.from('listings').upsert(stripOptionalPartConditionColumns(entry.row), { onConflict: 'id' }),
                  { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:batch-row-uuid-compat' }
                ));
              }
              return { entry, rowErr };
            } catch (rowErr) {
              return { entry, rowErr };
            }
          })
        );
        for (const { entry, rowErr } of results) {
          if (!rowErr) imported.push(mapListingRowToClient(entry.row));
          else failedRows.push({ item: entry.item, error: rowErr.message || 'تعذر حفظ الصف.' });
        }
      }
    }

    if (externalKeyRows.length > 0) {
      let { error } = await runDbOperation(
        () => supabase.from('listings').upsert(externalKeyRows.map(e => e.row), { onConflict: 'seller_id,external_key' }),
        { timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs, label: 'supabase:batch-upsert-external' }
      );
      if (error && isMissingPartConditionColumnError(error)) {
        ({ error } = await runDbOperation(
          () => supabase.from('listings').upsert(externalKeyRows.map(e => stripOptionalPartConditionColumns(e.row)), { onConflict: 'seller_id,external_key' }),
          { timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs, label: 'supabase:batch-upsert-external-compat' }
        ));
      }
      if (!error) {
        for (const entry of externalKeyRows) {
          imported.push(mapListingRowToClient({ ...entry.row, id: entry.id }));
        }
      } else {
        const results = await Promise.all(
          externalKeyRows.map(async entry => {
            try {
              let { error: rowErr } = await runDbOperation(
                () => supabase.from('listings').upsert(entry.row, { onConflict: 'seller_id,external_key' }),
                { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:batch-row-external' }
              );
              if (rowErr && isMissingPartConditionColumnError(rowErr)) {
                ({ error: rowErr } = await runDbOperation(
                  () => supabase.from('listings').upsert(stripOptionalPartConditionColumns(entry.row), { onConflict: 'seller_id,external_key' }),
                  { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:batch-row-external-compat' }
                ));
              }
              return { entry, rowErr };
            } catch (rowErr) {
              return { entry, rowErr };
            }
          })
        );
        for (const { entry, rowErr } of results) {
          if (!rowErr) imported.push(mapListingRowToClient({ ...entry.row, id: entry.id }));
          else failedRows.push({ item: entry.item, error: rowErr.message || 'تعذر حفظ الصف.' });
        }
      }
    }
  }

  // Optional trade prices from import rows (matched by external key / id).
  const tradeRows = (Array.isArray(listingsArray) ? listingsArray : [])
    .filter(item => item && item.tradePrice !== undefined && item.tradePrice !== null && item.tradePrice !== '');
  for (const item of tradeRows) {
    const match = imported.find(entry => (
      (item.externalKey && entry.externalKey === item.externalKey)
      || (item.id && entry.id === item.id)
    ));
    if (match?.id) {
      await setListingTradePrice(match.id, item.tradePrice).catch((err) => {
        console.warn('Import trade price not saved:', err?.message || err);
      });
    }
  }
  invalidateApprovedListingsCache();
  void syncSellerProfileVehiclesFromListings(sellerId);
  return {
    imported,
    errors: failedRows,
    successCount: imported.length,
    failedCount: failedRows.length,
    failedRows
  };
}

async function buildSafeListingUpdatePayload(updates = {}, seller = null) {
  const safeUpdates = {};

  if (updates.status !== undefined) {
    const normalizedStatus = String(updates.status).trim().toLowerCase();
    const isAdmin = await checkIsAdmin(seller);
    if (!['draft', 'pending', 'approved', 'rejected'].includes(normalizedStatus)) {
      throw new Error('حالة الإعلان غير صالحة.');
    }
    if (normalizedStatus === 'rejected' && !isAdmin) {
      const err = new Error('رفض الإعلانات متاح للمسؤول الرئيسي فقط.');
      err.code = 'auth/admin-required';
      throw err;
    }
    safeUpdates.status = normalizedStatus;
  }
  if (updates.price !== undefined) {
    const parsedPrice = parseOptionalPrice(updates.price);
    if (!parsedPrice.ok) throw new Error(parsedPrice.error);
    safeUpdates.price = parsedPrice.price;
  }
  if (updates.quantity !== undefined) safeUpdates.quantity = Math.max(0, Math.floor(Number(updates.quantity)));
  if (updates.trackInventory !== undefined) safeUpdates.track_inventory = Boolean(updates.trackInventory);
  if (updates.isAvailable !== undefined) safeUpdates.is_available = Boolean(updates.isAvailable);
  if (safeUpdates.status === 'draft') safeUpdates.is_available = false;
  if (updates.partName !== undefined) safeUpdates.part_name = String(updates.partName).trim();
  // partNumber/OEM intentionally ignored: field removed from the website.
  if (updates.category !== undefined) safeUpdates.category = String(updates.category).trim();
  if (updates.subcategory !== undefined) safeUpdates.subcategory = String(updates.subcategory).trim();
  if (updates.position !== undefined) {
    const posType = getPartPositionType(updates.subcategory || '', updates.category || '');
    safeUpdates.position = updates.position
      ? (normalizePositionValue(updates.position, posType === POSITION_TYPES.NONE ? '' : posType) || null)
      : null;
  }
  if (updates.make !== undefined || updates.model !== undefined) {
    const canonicalVehicle = resolveCanonicalVehicle(updates.make, updates.model, { inferGenerationFromYear: false });
    if (updates.make !== undefined) {
      safeUpdates.make = canonicalVehicle.makeEntry
        ? canonicalVehicle.makeSlug
        : String(updates.make || '').trim().toLowerCase();
    }
    if (updates.model !== undefined) {
      safeUpdates.model = (canonicalVehicle.modelEntry || canonicalVehicle.legacyFamily)
        ? canonicalVehicle.modelSlug
        : String(updates.model || '').trim().toLowerCase();
    }
  }
  if (updates.year !== undefined) safeUpdates.year = formatCompactYearField(updates.year, { maxLength: 40 });
  if (updates.engineCC !== undefined || updates.engine_cc !== undefined) {
    safeUpdates.engine_cc = normalizeEngineCC(updates.engineCC ?? updates.engine_cc ?? '') || null;
  }
  if (updates.warrantyDays !== undefined) {
    const normalizedDays = normalizeWarrantyDays(updates.warrantyDays, DEFAULT_WARRANTY_DAYS);
    safeUpdates.warranty_days = normalizedDays;
    safeUpdates.return_terms = formatWarrantyLabel(normalizedDays, 'ar');
  }
  if (updates.source !== undefined) safeUpdates.source = String(updates.source || '').trim().slice(0, 150);
  if (updates.fitmentEvidence !== undefined) safeUpdates.fitment_evidence = String(updates.fitmentEvidence || '').trim().slice(0, 500);
  if (updates.sellerName !== undefined) safeUpdates.seller_name = String(updates.sellerName || '').trim().slice(0, 200);
  if (updates.sellerContact !== undefined) safeUpdates.seller_contact = String(updates.sellerContact || '').trim().slice(0, 60);
  if (updates.sellerLocation !== undefined) safeUpdates.seller_location = String(updates.sellerLocation || '').trim().slice(0, 200);
  if (updates.deliveryTerms !== undefined) safeUpdates.delivery_terms = String(updates.deliveryTerms || '').trim().slice(0, 500);
  if (updates.returnTerms !== undefined) safeUpdates.return_terms = String(updates.returnTerms || '').trim().slice(0, 500);
  if (updates.photoUrls !== undefined) safeUpdates.photo_urls = Array.isArray(updates.photoUrls) ? updates.photoUrls.slice(0, 5) : [];
  if (
    updates.partType !== undefined
    || updates.conditionGrade !== undefined
    || updates.manufacturerCountry !== undefined
  ) {
    const check = validatePartCondition({
      partType: updates.partType,
      conditionGrade: updates.conditionGrade,
      manufacturerCountry: updates.manufacturerCountry,
      requireGradeForUsed: true
    });
    if (!check.ok) {
      throw new Error(check.error);
    }
    safeUpdates.condition = formatPartConditionForStorage(check);
    safeUpdates.part_type = check.partType;
    safeUpdates.condition_grade = check.conditionGrade;
    safeUpdates.manufacturer_country = check.manufacturerCountry;
  } else if (updates.condition !== undefined) {
    safeUpdates.condition = String(updates.condition || '').trim().slice(0, 200);
  }

  safeUpdates.last_verified_date = new Date().toISOString().split('T')[0];
  return safeUpdates;
}

export async function updateListing(id, updates = {}) {
  const seller = await ensureSellerAuth();
  const isAdmin = await checkIsAdmin(seller);
  const safeUpdates = await buildSafeListingUpdatePayload(updates, seller);

  // Full-edit rules: material edits to an approved listing re-enter
  // moderation; editing a rejected listing resubmits it. Price/quantity
  // edits stay live. The DB trigger (migration 038) enforces the same.
  let materialChanges = [];
  let resubmitted = false;
  if (!isAdmin && updates.status === undefined) {
    const { data: beforeRow } = await runDbOperation(
      () => supabase.from('listings').select('*').eq('id', id).eq('seller_id', seller.uid).maybeSingle(),
      { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:read-listing-before-edit' }
    );
    if (!beforeRow) {
      throw new Error('الإعلان مش موجود أو مش بتاعك. حدّث الصفحة وحاول تاني.');
    }
    const before = mapListingRowToClient(beforeRow);
    if (updates.make !== undefined || updates.model !== undefined || updates.year !== undefined) {
      const yearError = listingYearError({
        make: updates.make ?? before.make,
        model: updates.model ?? before.model,
        year: updates.year ?? before.year
      });
      if (yearError) throw new Error(yearError);
    }
    // Condition text is derived from structured fields; compare those.
    const resolved = resolveEditedListingStatus(before, updates);
    materialChanges = resolved.materialChanges;
    resubmitted = resolved.resubmitted;
    if (resolved.status !== before.status) {
      safeUpdates.status = resolved.status;
      if (resolved.status === 'pending' && before.status === 'approved') {
        safeUpdates.is_available = before.isAvailable !== false;
      }
    }
  }

  const executeUpdate = (payload) => runDbOperation(
    () => {
      let query = supabase.from('listings').update(payload).eq('id', id);
      if (!isAdmin) {
        query = query.eq('seller_id', seller.uid);
      }
      return query.select('id,status').maybeSingle();
    },
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:update-listing' }
  );

  let { data: updatedRow, error } = await executeUpdate(safeUpdates);
  if (error && isMissingPartConditionColumnError(error)) {
    ({ data: updatedRow, error } = await executeUpdate(stripOptionalPartConditionColumns(safeUpdates)));
  }
  if (error) {
    throw mapSupabaseError(error, 'تعذر تحديث الإعلان.');
  }
  if (!updatedRow) {
    throw new Error('الإعلان مش موجود أو مش بتاعك. حدّث الصفحة وحاول تاني.');
  }

  let tradePriceResult = null;
  if (!isAdmin && updates.tradePrice !== undefined) {
    tradePriceResult = await setListingTradePrice(id, updates.tradePrice);
  }

  invalidateApprovedListingsCache();
  if (!isAdmin) {
    void syncSellerProfileVehiclesFromListings(seller.uid);
  }
  return {
    id: updatedRow.id,
    status: updatedRow.status,
    materialChanges,
    resubmitted,
    sentToModeration: updatedRow.status === 'pending' && materialChanges.length > 0,
    tradePricePendingMigration: Boolean(tradePriceResult?.pendingMigration)
  };
}

// --- Bulk-photo drafts ---------------------------------------------------
// Every draft write is scoped by id + seller_id + status='draft' in one
// query, so a seller can only ever touch their own drafts (RLS enforces
// the same ownership server-side) and a published listing can never be
// silently edited/deleted through the draft path. Zero matched rows is
// an error, not a silent success.
async function runGuardedDraftUpdate(id, updates, seller) {
  const safeUpdates = await buildSafeListingUpdatePayload(updates, seller);
  const execute = (payload) => runDbOperation(
    () => supabase.from('listings').update(payload)
      .eq('id', id)
      .eq('seller_id', seller.uid)
      .eq('status', 'draft')
      .select('id,status')
      .maybeSingle(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:update-draft-listing' }
  );
  let { data, error } = await execute(safeUpdates);
  if (error && isMissingPartConditionColumnError(error)) {
    ({ data, error } = await execute(stripOptionalPartConditionColumns(safeUpdates)));
  }
  if (error) throw mapSupabaseError(error, 'تعذر تحديث المسودة.');
  if (!data) throw new Error('المسودة مش موجودة أو مش بتاعتك أو اتنشرت خلاص. حدّث الصفحة وحاول تاني.');
  return data;
}

export async function updateDraftListing(id, updates = {}) {
  const seller = await ensureSellerAuth();
  const { status: _ignored, ...rest } = updates || {};
  await runGuardedDraftUpdate(id, { ...rest, status: 'draft', isAvailable: false }, seller);
  return true;
}

export async function publishDraftListing(id, draft = {}, { isVerified = false } = {}) {
  const check = validateDraftForPublish(draft);
  if (!check.ok) {
    const err = new Error(check.errors[0]);
    err.validationErrors = check.errors;
    throw err;
  }
  const seller = await ensureSellerAuth();
  const status = publishStatusForSeller(isVerified);
  const data = await runGuardedDraftUpdate(id, {
    partName: draft.partName,
    price: parseOptionalPrice(draft.price).price,
    category: draft.category,
    subcategory: draft.subcategory,
    position: draft.position || null,
    make: draft.make,
    model: draft.model,
    year: draft.year || '',
    engineCC: draft.engineCC || null,
    partType: draft.partType,
    conditionGrade: draft.conditionGrade || null,
    manufacturerCountry: draft.manufacturerCountry || '',
    // Seller publish defaults (warranty/delivery/return/track-inventory)
    // are merged in by the bulk page; only write what was supplied.
    ...(draft.warrantyDays !== undefined ? { warrantyDays: draft.warrantyDays } : {}),
    ...(draft.deliveryTerms !== undefined ? { deliveryTerms: draft.deliveryTerms } : {}),
    ...(draft.returnTerms !== undefined ? { returnTerms: draft.returnTerms } : {}),
    ...(draft.trackInventory !== undefined ? { trackInventory: Boolean(draft.trackInventory) } : {}),
    status,
    isAvailable: true
  }, seller);
  invalidateApprovedListingsCache();
  void syncSellerProfileVehiclesFromListings(seller.uid);
  // The DB trigger coerces unverified sellers to pending; report the
  // status the row actually landed in.
  return { id: data.id, status: data.status || status };
}

export async function deleteDraftListing(id) {
  const seller = await ensureSellerAuth();
  const { data, error } = await runDbOperation(
    () => supabase.from('listings').delete()
      .eq('id', id)
      .eq('seller_id', seller.uid)
      .eq('status', 'draft')
      .select('photo_urls'),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:delete-draft-listing' }
  );
  if (error) throw mapSupabaseError(error, 'تعذر حذف المسودة.');
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('المسودة مش موجودة أو مش بتاعتك أو اتنشرت خلاص. حدّث الصفحة وحاول تاني.');
  }
  cleanupDeletedListingPhotos(data, seller.uid);
  return true;
}

export async function addListingPhotoIfUnchanged(id, photoUrl) {
  const seller = await ensureSellerAuth();
  const { data: current, error: readError } = await runDbOperation(
    () => supabase.from('listings').select('photo_urls,updated_at').eq('id', id).eq('seller_id', seller.uid).maybeSingle(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:read-listing-photos' }
  );
  if (readError) throw mapSupabaseError(readError, 'تعذر تحميل صور القطعة.');
  if (!current?.updated_at) throw new Error('القطعة غير موجودة أو لم تعد متاحة.');
  const photos = getRealProductPhotos({ photoUrls: current.photo_urls });
  if (photos.length >= 5) throw new Error('الحد الأقصى 5 صور للقطعة.');
  const nextPhotoUrls = getRealProductPhotos({ photoUrls: [...photos, photoUrl] });
  if (nextPhotoUrls.length !== photos.length + 1) throw new Error('رابط الصورة غير صالح أو مكرر.');
  const { data, error } = await runDbOperation(
    () => supabase.from('listings')
      .update({ photo_urls: nextPhotoUrls })
      .eq('id', id)
      .eq('seller_id', seller.uid)
      .eq('updated_at', current.updated_at)
      .select('photo_urls,updated_at')
      .maybeSingle(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:add-listing-photo' }
  );
  if (error) throw mapSupabaseError(error, 'تعذر حفظ صورة القطعة.');
  if (!data) throw new Error('تغيرت صور القطعة أو لم تعد متاحة. حدّث الصفحة ثم حاول مجدداً.');
  invalidateApprovedListingsCache();
  return { photoUrls: data.photo_urls, updatedAt: data.updated_at };
}

export async function bulkUpdateListings(ids = [], updates = {}) {
  const seller = await ensureSellerAuth();
  const isAdmin = await checkIsAdmin(seller);
  const uniqueIds = Array.from(new Set((Array.isArray(ids) ? ids : []).map(id => String(id || '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { updatedIds: [], updatedCount: 0 };
  }

  const safeUpdates = await buildSafeListingUpdatePayload(updates, seller);
  const CHUNK_SIZE = 100;

  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
    const { error } = await runDbOperation(
      () => {
        let query = supabase.from('listings').update(safeUpdates).in('id', chunk);
        if (!isAdmin) {
          query = query.eq('seller_id', seller.uid);
        }
        return query;
      },
      { timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs, label: 'supabase:bulk-update-listings' }
    );
    if (error) {
      throw mapSupabaseError(error, 'تعذر تنفيذ التحديث الجماعي على القطع المحددة.');
    }
  }

  invalidateApprovedListingsCache();
  if (!isAdmin) {
    void syncSellerProfileVehiclesFromListings(seller.uid);
  }
  return { updatedIds: uniqueIds, updatedCount: uniqueIds.length };
}

export function extractListingStoragePaths(photoUrls = [], ownerUid = '') {
  if (!Array.isArray(photoUrls) || photoUrls.length === 0) return [];
  const marker = `/storage/v1/object/public/${LISTING_PHOTOS_BUCKET}/`;
  const safeUid = String(ownerUid || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const paths = [];
  for (const rawUrl of photoUrls) {
    if (typeof rawUrl !== 'string') continue;
    const idx = rawUrl.indexOf(marker);
    if (idx === -1) continue;
    const objectPath = decodeURIComponent(rawUrl.slice(idx + marker.length).split('?')[0]).replace(/^\/+/, '');
    if (!objectPath.startsWith('listings/')) continue;
    if (safeUid && !objectPath.startsWith(`listings/${safeUid}/`)) continue;
    paths.push(objectPath);
  }
  return Array.from(new Set(paths));
}

function cleanupDeletedListingPhotos(rows = [], ownerUid = '') {
  const allUrls = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (Array.isArray(row?.photo_urls)) {
      allUrls.push(...row.photo_urls);
    }
  }
  const paths = extractListingStoragePaths(allUrls, ownerUid);
  if (paths.length === 0) return;
  Promise.resolve()
    .then(() => supabase.storage.from(LISTING_PHOTOS_BUCKET).remove(paths))
    .catch(err => {
      console.warn('Could not clean up listing storage objects:', err?.message || err);
    });
}

export async function deleteListing(id) {
  const seller = await ensureSellerAuth();
  const isAdmin = await checkIsAdmin(seller);
  const { data: deletedRows, error } = await runDbOperation(
    () => {
      let query = supabase.from('listings').delete().eq('id', id);
      if (!isAdmin) {
        query = query.eq('seller_id', seller.uid);
      }
      return query.select('photo_urls');
    },
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:delete-listing' }
  );
  if (error) {
    throw mapSupabaseError(error, 'تعذر حذف الإعلان.');
  }

  cleanupDeletedListingPhotos(deletedRows, isAdmin ? '' : seller.uid);
  invalidateApprovedListingsCache();
  if (!isAdmin) {
    void syncSellerProfileVehiclesFromListings(seller.uid);
  }
  return true;
}

export async function bulkDeleteListings(ids = []) {
  const seller = await ensureSellerAuth();
  const isAdmin = await checkIsAdmin(seller);
  const uniqueIds = Array.from(new Set((Array.isArray(ids) ? ids : []).map(id => String(id || '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { deletedIds: [], deletedCount: 0, failedIds: [], hasOrderLinkedFailures: false };
  }

  const CHUNK_SIZE = 100;
  const deletedIds = [];
  const failedIds = [];
  const deletedPhotoRows = [];
  let hasOrderLinkedFailures = false;

  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
    const { data: chunkDeleted, error } = await runDbOperation(
      () => {
        let query = supabase.from('listings').delete().in('id', chunk);
        if (!isAdmin) {
          query = query.eq('seller_id', seller.uid);
        }
        return query.select('photo_urls');
      },
      { timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs, label: 'supabase:bulk-delete-listings' }
    );

    if (!error) {
      deletedIds.push(...chunk);
      if (Array.isArray(chunkDeleted)) deletedPhotoRows.push(...chunkDeleted);
      continue;
    }

    // If a listing in the chunk is referenced by existing orders (FK 23503), delete the remaining items concurrently (bounded by dbConcurrencyPool)
    if (error.code === '23503') {
      hasOrderLinkedFailures = true;
      const singleResults = await Promise.all(
        chunk.map(async id => {
          try {
            const { data: singleDeleted, error: singleErr } = await runDbOperation(
              () => {
                let query = supabase.from('listings').delete().eq('id', id);
                if (!isAdmin) {
                  query = query.eq('seller_id', seller.uid);
                }
                return query.select('photo_urls');
              },
              { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:bulk-delete-single' }
            );
            return { id, singleDeleted, singleErr };
          } catch (singleErr) {
            return { id, singleDeleted: null, singleErr };
          }
        })
      );
      for (const { id, singleDeleted, singleErr } of singleResults) {
        if (!singleErr) {
          deletedIds.push(id);
          if (Array.isArray(singleDeleted)) deletedPhotoRows.push(...singleDeleted);
        } else {
          failedIds.push(id);
          if (singleErr.code === '23503') hasOrderLinkedFailures = true;
        }
      }
      continue;
    }

    throw mapSupabaseError(error, 'تعذر حذف القطع المحددة.');
  }

  cleanupDeletedListingPhotos(deletedPhotoRows, isAdmin ? '' : seller.uid);
  invalidateApprovedListingsCache();
  if (!isAdmin) {
    void syncSellerProfileVehiclesFromListings(seller.uid);
  }
  return {
    deletedIds,
    deletedCount: deletedIds.length,
    failedIds,
    hasOrderLinkedFailures
  };
}

// ---------------------------------------------------------------------------
// Image Compression & Stateless Cloud Storage (S3/R2 -> Cloudinary -> Supabase Storage)
// ---------------------------------------------------------------------------

// Listing photos are compressed client-side before upload (shared helper:
// max 1600px, WebP/JPEG q~0.8, target <400KB, EXIF orientation baked in,
// already-small files untouched). Compression never blocks the upload: on
// failure the original file is uploaded and server validation still applies.
// The one exception is an undecodable HEIC/HEIF original, which buyer
// browsers cannot display, so it keeps the previous Arabic error.
export async function uploadListingPhoto(file, { compressedWebp = false } = {}) {
  validateImageFile(file);
  const seller = await ensureSellerAuth();
  if (compressedWebp && (file.type !== 'image/webp' || file.size > 250 * 1024)) {
    throw new Error('صورة WebP المضغوطة يجب ألا تتجاوز 250 كيلوبايت.');
  }
  let blob = file;
  let contentType = 'image/webp';
  if (!compressedWebp) {
    const compressed = await compressImage(file);
    if (!compressed.compressed && !compressed.skipped &&
        ['image/heic', 'image/heif'].includes(String(file.type || '').toLowerCase())) {
      throw new Error('تعذر قراءة الصورة. جرّب صورة أخرى بصيغة JPG أو PNG.');
    }
    blob = compressed.blob || file;
    contentType = compressed.contentType || String(file.type || 'image/jpeg').toLowerCase();
  }

  const result = await uploadCompressedPhoto({
    blob,
    dataUrl: null,
    contentType,
    sizeBytes: blob?.size || file.size,
    getAccessToken,
    uploadToSupabaseStorage: async (uploadBlob, mime) => {
      const safeUid = String(seller.uid || 'seller').replace(/[^a-zA-Z0-9_-]/g, '');
      const objectPath = `listings/${safeUid}/${generateProductUuid()}.${imageExtensionForType(contentType)}`;
      const { error: uploadError } = await supabase.storage
        .from(LISTING_PHOTOS_BUCKET)
        .upload(objectPath, uploadBlob, {
          contentType: mime || contentType,
          cacheControl: '31536000',
          upsert: false
        });
      if (uploadError) {
        throw mapSupabaseError(uploadError, 'تعذر رفع الصورة إلى Supabase Storage.');
      }
      const { data: urlData } = supabase.storage
        .from(LISTING_PHOTOS_BUCKET)
        .getPublicUrl(objectPath);
      return urlData?.publicUrl || '';
    }
  });

  // Inline data-URL fallback (cloud storage unavailable): a <400KB photo
  // base64-inflates past the per-photo inline budget and would eat the whole
  // listing payload, so re-encode tighter just for this degraded path.
  if (result.storage === 'inline-fallback' && result.url.length > MAX_IMAGE_DATA_URL_LENGTH) {
    try {
      const small = await compressImage(file, { maxDimension: 960, targetBytes: 150_000 });
      const smallUrl = await blobToDataUrl(small.blob || file);
      if (smallUrl && smallUrl.length < result.url.length) return smallUrl;
    } catch {
      // Keep the original inline URL; listing validation still applies.
    }
  }
  return result.url;
}
