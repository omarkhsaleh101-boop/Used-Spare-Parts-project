/**
 * Marketplace Supply Moderation Engine
 * Pure, deterministic aggregation of vehicle catalog coverage, active seller depth,
 * year-by-year supply gaps, buyer demand signals, filtering, sorting, and CSV export.
 */

import {
  POPULAR_MAKE_SLUGS,
  VEHICLE_YEAR_MAX,
  VEHICLE_YEAR_MIN,
  getAllMakes,
  normalizeVehicleSearchText,
  resolveCanonicalMake,
  resolveCanonicalModel
} from '../listings/vehicle-catalog.js';
import { ADMIN_CATEGORY_OPTIONS, escapeCsvCell } from './admin-helpers.js';

export const DEFAULT_TARGET_YEAR_START = 2015;
export const DEFAULT_TARGET_YEAR_END = 2026;
export const LOW_SUPPLY_MAX_SELLERS = 1;
export const LOW_SUPPLY_MIN_PARTS = 3;

const POPULAR_MAKE_SET = new Set(POPULAR_MAKE_SLUGS);
const POPULAR_MAKE_RANK = new Map(POPULAR_MAKE_SLUGS.map((slug, idx) => [slug, idx]));

const CATEGORY_LABEL_BY_VALUE = new Map(
  ADMIN_CATEGORY_OPTIONS.map(opt => [opt.value.toLowerCase(), opt.label])
);

const ARABIC_DIGIT_MAP = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
};

function toAsciiDigits(value) {
  return String(value ?? '').replace(/[٠-٩۰-۹]/g, ch => ARABIC_DIGIT_MAP[ch] || ch);
}

/**
 * Parses a listing year string (single year, hyphen/en-dash range, "to" range, or comma/slash list)
 * into a sorted, deduplicated array of integer years clamped to [minYear, maxYear].
 */
export function parseListingYears(
  rawYear,
  { minYear = VEHICLE_YEAR_MIN, maxYear = VEHICLE_YEAR_MAX } = {}
) {
  const cleaned = toAsciiDigits(rawYear).trim();
  if (!cleaned) return [];

  const years = new Set();

  // 1. Expand explicit year ranges (e.g. "2015-2019", "2015 – 2019", "2015 to 2019", "2015:2019")
  const rangeRegex = /\b(19\d{2}|20\d{2})\s*(?:-|–|—|\bto\b|:|إلى|الى|حتي|حتى)\s*(19\d{2}|20\d{2})\b/gi;
  let match;
  while ((match = rangeRegex.exec(cleaned)) !== null) {
    const y1 = Number(match[1]);
    const y2 = Number(match[2]);
    if (!Number.isInteger(y1) || !Number.isInteger(y2)) continue;
    const start = Math.max(minYear, Math.min(y1, y2));
    const end = Math.min(maxYear, Math.max(y1, y2));
    for (let yr = start; yr <= end; yr += 1) {
      years.add(yr);
    }
  }

  // 2. Capture standalone 4-digit years (e.g. "2018", "2019, 2021, 2023")
  const singleRegex = /\b(19\d{2}|20\d{2})\b/g;
  while ((match = singleRegex.exec(cleaned)) !== null) {
    const yr = Number(match[1]);
    if (Number.isInteger(yr) && yr >= minYear && yr <= maxYear) {
      years.add(yr);
    }
  }

  return Array.from(years).sort((a, b) => a - b);
}

/**
 * Compresses an array of integer years into readable consecutive spans.
 * Example: [2015, 2016, 2017, 2020, 2022, 2023] -> "2015-2017, 2020, 2022-2023"
 */
export function formatYearRanges(years = []) {
  const sorted = Array.from(
    new Set(
      (Array.isArray(years) ? years : [])
        .map(Number)
        .filter(yr => Number.isInteger(yr))
    )
  ).sort((a, b) => a - b);

  if (sorted.length === 0) return '';

  const spans = [];
  let start = sorted[0];
  let prev = sorted[0];

  for (let i = 1; i < sorted.length; i += 1) {
    const cur = sorted[i];
    if (cur === prev + 1) {
      prev = cur;
    } else {
      spans.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = cur;
      prev = cur;
    }
  }
  spans.push(start === prev ? `${start}` : `${start}-${prev}`);
  return spans.join(', ');
}

function normalizeSellerRecord(raw = {}) {
  const id = String(raw.id || raw.seller_id || '').trim();
  if (!id) return null;
  return {
    id,
    storeName: String(raw.storeName ?? raw.store_name ?? '').trim(),
    sellerName: String(raw.sellerName ?? raw.seller_name ?? '').trim(),
    phone: String(raw.phone ?? '').trim(),
    governorate: String(raw.governorate ?? '').trim(),
    area: String(raw.area ?? '').trim(),
    isVerified: Boolean(raw.isVerified ?? raw.is_verified),
    isSuspended: Boolean(raw.isSuspended ?? raw.is_suspended)
  };
}

function resolveCategoryDisplayLabel(rawCategory) {
  const raw = String(rawCategory || '').trim();
  if (!raw) return 'Uncategorized';
  return CATEGORY_LABEL_BY_VALUE.get(raw.toLowerCase()) || raw;
}

function createEmptyAccumulator({
  key,
  makeSlug,
  makeName,
  makeAr = '',
  modelSlug,
  modelName,
  modelAr = '',
  isPopularMake = false,
  inCatalog = true
}) {
  return {
    key,
    makeSlug,
    makeName,
    makeAr,
    modelSlug,
    modelName,
    modelAr,
    isPopularMake,
    inCatalog,
    activePartsCount: 0,
    pendingPartsCount: 0,
    rejectedPartsCount: 0,
    unavailablePartsCount: 0,
    totalPartsCount: 0,
    activeStockUnits: 0,
    unspecifiedYearActiveParts: 0,
    activeSellerIds: new Set(),
    verifiedSellerIds: new Set(),
    allSellerIds: new Set(),
    sellerStats: new Map(),
    coveredYears: new Set(),
    yearBuckets: new Map(),
    categoryCounts: new Map(),
    demandRequestsCount: 0,
    openDemandRequestsCount: 0
  };
}

function recordListingIntoBucket(acc, listing, sellerRec, parsedYears) {
  const status = String(listing.status || 'pending').trim().toLowerCase();
  const isAvailable = listing.is_available !== false && listing.isAvailable !== false;
  const sellerSuspended = Boolean(sellerRec?.isSuspended);
  const sellerVerified = Boolean(sellerRec?.isVerified);
  const isActiveLive = status === 'approved' && isAvailable && !sellerSuspended;

  acc.totalPartsCount += 1;

  if (isActiveLive) {
    acc.activePartsCount += 1;
    const qty = Math.max(0, Number(listing.quantity ?? 0));
    if (Number.isFinite(qty)) acc.activeStockUnits += qty;
  } else if (status === 'pending') {
    acc.pendingPartsCount += 1;
  } else if (status === 'rejected') {
    acc.rejectedPartsCount += 1;
  } else {
    acc.unavailablePartsCount += 1;
  }

  const sellerId = String(listing.seller_id || listing.sellerId || sellerRec?.id || '').trim() || 'unknown-seller';
  acc.allSellerIds.add(sellerId);
  if (isActiveLive) {
    acc.activeSellerIds.add(sellerId);
    if (sellerVerified) {
      acc.verifiedSellerIds.add(sellerId);
    }
  }

  let sEntry = acc.sellerStats.get(sellerId);
  if (!sEntry) {
    sEntry = {
      id: sellerId,
      storeName: sellerRec?.storeName || String(listing.seller_name || listing.sellerName || '').trim() || 'Unnamed Seller',
      sellerName: sellerRec?.sellerName || '',
      phone: sellerRec?.phone || '',
      governorate: sellerRec?.governorate || '',
      area: sellerRec?.area || '',
      isVerified: sellerVerified,
      isSuspended: sellerSuspended,
      activeParts: 0,
      pendingParts: 0,
      totalParts: 0,
      coveredYears: new Set()
    };
    acc.sellerStats.set(sellerId, sEntry);
  }
  sEntry.totalParts += 1;
  if (isActiveLive) sEntry.activeParts += 1;
  else if (status === 'pending') sEntry.pendingParts += 1;

  if (isActiveLive) {
    const catLabel = resolveCategoryDisplayLabel(listing.category);
    acc.categoryCounts.set(catLabel, (acc.categoryCounts.get(catLabel) || 0) + 1);

    if (parsedYears.length === 0) {
      acc.unspecifiedYearActiveParts += 1;
    } else {
      for (const yr of parsedYears) {
        acc.coveredYears.add(yr);
        sEntry.coveredYears.add(yr);
        let yb = acc.yearBuckets.get(yr);
        if (!yb) {
          yb = { activeParts: 0, sellerIds: new Set() };
          acc.yearBuckets.set(yr, yb);
        }
        yb.activeParts += 1;
        yb.sellerIds.add(sellerId);
      }
    }
  }
}

function classifySupplyStatus({ activeSellerCount, activePartsCount }) {
  if (activeSellerCount === 0 || activePartsCount === 0) return 'gap';
  if (activeSellerCount <= LOW_SUPPLY_MAX_SELLERS || activePartsCount < LOW_SUPPLY_MIN_PARTS) return 'low';
  return 'covered';
}

function buildRecommendedAction(row) {
  if (row.supplyStatus === 'gap') {
    if (row.pendingPartsCount > 0) {
      return `Approve ${row.pendingPartsCount} pending listing(s) to activate supply`;
    }
    if (row.demandRequestsCount > 0) {
      return `Urgent: ${row.demandRequestsCount} buyer request(s) with 0 sellers — onboard seller`;
    }
    return row.isPopularMake
      ? 'High-priority Egypt make gap — recruit seller & upload parts'
      : 'Recruit seller or upload initial parts';
  }
  if (row.supplyStatus === 'low') {
    if (row.activeSellerCount === 1) {
      return 'Single-seller risk — add 1+ backup seller';
    }
    return 'Expand catalog depth (3+ active parts)';
  }
  if (row.missingTargetYears.length > 0) {
    return `Fill missing model years (${formatYearRanges(row.missingTargetYears)})`;
  }
  return 'Healthy coverage';
}

/**
 * Builds the full marketplace supply index across all canonical Egyptian vehicle catalog models
 * plus any uncatalogued models present in listings.
 */
export function buildMarketplaceSupplyIndex({
  listings = [],
  sellers = [],
  customRequests = [],
  targetYearStart = DEFAULT_TARGET_YEAR_START,
  targetYearEnd = DEFAULT_TARGET_YEAR_END
} = {}) {
  const safeStart = Math.max(VEHICLE_YEAR_MIN, Math.min(targetYearStart, targetYearEnd));
  const safeEnd = Math.min(VEHICLE_YEAR_MAX, Math.max(targetYearStart, targetYearEnd));
  const targetYears = [];
  for (let yr = safeStart; yr <= safeEnd; yr += 1) {
    targetYears.push(yr);
  }

  const sellerMap = new Map();
  for (const rawSeller of Array.isArray(sellers) ? sellers : []) {
    const rec = normalizeSellerRecord(rawSeller);
    if (rec) sellerMap.set(rec.id, rec);
  }

  const buckets = new Map();
  const catalogMakes = getAllMakes() || [];

  for (const make of catalogMakes) {
    const isPopularMake = POPULAR_MAKE_SET.has(make.slug);
    for (const model of make.models || []) {
      const key = `${make.slug}:${model.slug}`;
      buckets.set(
        key,
        createEmptyAccumulator({
          key,
          makeSlug: make.slug,
          makeName: make.en,
          makeAr: make.ar,
          modelSlug: model.slug,
          modelName: model.en,
          modelAr: model.ar,
          isPopularMake,
          inCatalog: true
        })
      );
    }
  }

  const globalActiveSellers = new Set();
  let totalActiveParts = 0;
  let totalPendingParts = 0;

  for (const listing of Array.isArray(listings) ? listings : []) {
    if (!listing || typeof listing !== 'object') continue;
    const rawMake = String(listing.make || '').trim();
    const rawModel = String(listing.model || '').trim();
    if (!rawMake && !rawModel) continue;

    const sellerId = String(listing.seller_id || listing.sellerId || '').trim();
    const sellerRec = sellerMap.get(sellerId) || null;
    const parsedYears = parseListingYears(listing.year);

    const status = String(listing.status || 'pending').trim().toLowerCase();
    const isAvailable = listing.is_available !== false && listing.isAvailable !== false;
    const isActiveLive = status === 'approved' && isAvailable && !sellerRec?.isSuspended;
    if (isActiveLive) {
      totalActiveParts += 1;
      if (sellerId) globalActiveSellers.add(sellerId);
    } else if (status === 'pending') {
      totalPendingParts += 1;
    }

    const resolved = resolveCanonicalModel(rawMake, rawModel, {
      year: parsedYears[0] ?? null,
      inferGenerationFromYear: true
    });

    if (resolved && !resolved.isLegacyFamily && resolved.make && resolved.model) {
      const key = `${resolved.make.slug}:${resolved.model.slug}`;
      const acc = buckets.get(key);
      if (acc) {
        recordListingIntoBucket(acc, listing, sellerRec, parsedYears);
      }
      continue;
    }

    if (resolved && resolved.isLegacyFamily && resolved.make && resolved.family) {
      const family = resolved.family;
      let matchedAnyGen = false;
      if (parsedYears.length > 0 && Array.isArray(family.yearRanges) && family.yearRanges.length > 0) {
        for (const range of family.yearRanges) {
          const overlapping = parsedYears.filter(yr => yr >= range.min && yr <= range.max);
          if (overlapping.length > 0) {
            const genKey = `${resolved.make.slug}:${range.slug}`;
            const acc = buckets.get(genKey);
            if (acc) {
              recordListingIntoBucket(acc, listing, sellerRec, overlapping);
              matchedAnyGen = true;
            }
          }
        }
      }
      if (!matchedAnyGen && Array.isArray(family.memberSlugs) && family.memberSlugs.length > 0) {
        const primarySlug = family.memberSlugs[family.memberSlugs.length - 1];
        const fallbackKey = `${resolved.make.slug}:${primarySlug}`;
        const acc = buckets.get(fallbackKey);
        if (acc) {
          recordListingIntoBucket(acc, listing, sellerRec, parsedYears);
        }
      }
      continue;
    }

    // Uncatalogued make/model fallback so real inventory is never silently dropped
    const canonicalMake = resolveCanonicalMake(rawMake);
    const makeSlug = canonicalMake ? canonicalMake.slug : `custom_${normalizeVehicleSearchText(rawMake) || 'other'}`;
    const makeName = canonicalMake ? canonicalMake.en : (rawMake || 'Other');
    const makeAr = canonicalMake ? canonicalMake.ar : '';
    const normModelSlug = normalizeVehicleSearchText(rawModel).replace(/\s+/g, '_') || 'unspecified';
    const uncatKey = `uncat:${makeSlug}:${normModelSlug}`;
    let acc = buckets.get(uncatKey);
    if (!acc) {
      acc = createEmptyAccumulator({
        key: uncatKey,
        makeSlug,
        makeName,
        makeAr,
        modelSlug: normModelSlug,
        modelName: rawModel || 'Unspecified Model',
        modelAr: '',
        isPopularMake: canonicalMake ? POPULAR_MAKE_SET.has(canonicalMake.slug) : false,
        inCatalog: false
      });
      buckets.set(uncatKey, acc);
    }
    recordListingIntoBucket(acc, listing, sellerRec, parsedYears);
  }

  // Attribute buyer demand from custom_requests (car_details free text)
  const makeMatchers = catalogMakes.map(make => {
    const makeTokens = Array.from(
      new Set([make.normEn, make.normAr].filter(t => t && t.length >= 2))
    );
    const modelMatchers = (make.models || []).map(model => {
      const shortEn = normalizeVehicleSearchText(String(model.en || '').replace(/\([^)]*\)/g, ''));
      const shortAr = normalizeVehicleSearchText(String(model.ar || '').replace(/\([^)]*\)/g, ''));
      const tokens = Array.from(
        new Set([model.normEn, model.normAr, shortEn, shortAr].filter(t => t && t.length >= 2))
      );
      return { key: `${make.slug}:${model.slug}`, tokens };
    });
    return { makeTokens, modelMatchers };
  });

  for (const req of Array.isArray(customRequests) ? customRequests : []) {
    const rawCar = String(req?.car_details ?? req?.carDetails ?? '').trim();
    if (!rawCar) continue;
    const normCar = ` ${normalizeVehicleSearchText(rawCar)} `;
    if (normCar.trim().length < 2) continue;
    const reqStatus = String(req?.status || 'pending').trim().toLowerCase();
    const isOpen = reqStatus === 'pending' || reqStatus === 'contacted';

    for (const mm of makeMatchers) {
      const hasMake = mm.makeTokens.some(tok => normCar.includes(` ${tok} `));
      if (!hasMake) continue;
      for (const modelMatcher of mm.modelMatchers) {
        const hasModel = modelMatcher.tokens.some(tok => normCar.includes(` ${tok} `));
        if (!hasModel) continue;
        const acc = buckets.get(modelMatcher.key);
        if (acc) {
          acc.demandRequestsCount += 1;
          if (isOpen) acc.openDemandRequestsCount += 1;
        }
      }
    }
  }

  // Finalize immutable-friendly rows + per-make rollups
  const rows = [];
  const makeRollupMap = new Map();

  for (const acc of buckets.values()) {
    const activeSellerCount = acc.activeSellerIds.size;
    const verifiedSellerCount = acc.verifiedSellerIds.size;
    const totalSellerCount = acc.allSellerIds.size;
    const supplyStatus = classifySupplyStatus({
      activeSellerCount,
      activePartsCount: acc.activePartsCount
    });

    const coveredYears = Array.from(acc.coveredYears).sort((a, b) => a - b);
    const coveredTargetYears = targetYears.filter(yr => acc.coveredYears.has(yr));
    const missingTargetYears = targetYears.filter(yr => !acc.coveredYears.has(yr));

    const yearCoverage = targetYears.map(yr => {
      const bucket = acc.yearBuckets.get(yr);
      return {
        year: yr,
        activeParts: bucket ? bucket.activeParts : 0,
        sellerCount: bucket ? bucket.sellerIds.size : 0
      };
    });

    const sellersList = Array.from(acc.sellerStats.values())
      .map(s => ({
        id: s.id,
        storeName: s.storeName,
        sellerName: s.sellerName,
        phone: s.phone,
        governorate: s.governorate,
        area: s.area,
        isVerified: s.isVerified,
        isSuspended: s.isSuspended,
        activeParts: s.activeParts,
        pendingParts: s.pendingParts,
        totalParts: s.totalParts,
        coveredYears: Array.from(s.coveredYears).sort((a, b) => a - b),
        coveredYearsLabel: formatYearRanges(Array.from(s.coveredYears))
      }))
      .sort((a, b) => b.activeParts - a.activeParts || b.totalParts - a.totalParts || a.storeName.localeCompare(b.storeName));

    const categories = Array.from(acc.categoryCounts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

    const sellerSearchNames = sellersList.map(s => `${s.storeName} ${s.sellerName}`).join(' ');
    const searchText = normalizeVehicleSearchText(
      `${acc.makeName} ${acc.makeAr} ${acc.makeSlug} ${acc.modelName} ${acc.modelAr} ${acc.modelSlug} ${sellerSearchNames}`
    );

    const row = {
      key: acc.key,
      makeSlug: acc.makeSlug,
      makeName: acc.makeName,
      makeAr: acc.makeAr,
      modelSlug: acc.modelSlug,
      modelName: acc.modelName,
      modelAr: acc.modelAr,
      isPopularMake: acc.isPopularMake,
      inCatalog: acc.inCatalog,
      supplyStatus,
      activeSellerCount,
      verifiedSellerCount,
      totalSellerCount,
      activePartsCount: acc.activePartsCount,
      pendingPartsCount: acc.pendingPartsCount,
      rejectedPartsCount: acc.rejectedPartsCount,
      totalPartsCount: acc.totalPartsCount,
      activeStockUnits: acc.activeStockUnits,
      unspecifiedYearActiveParts: acc.unspecifiedYearActiveParts,
      coveredYears,
      coveredYearsLabel: formatYearRanges(coveredYears),
      coveredTargetYears,
      missingTargetYears,
      missingTargetYearsLabel: formatYearRanges(missingTargetYears),
      yearCoverage,
      categories,
      sellers: sellersList,
      demandRequestsCount: acc.demandRequestsCount,
      openDemandRequestsCount: acc.openDemandRequestsCount,
      searchText
    };
    row.recommendedAction = buildRecommendedAction(row);
    rows.push(row);

    let rollup = makeRollupMap.get(acc.makeSlug);
    if (!rollup) {
      rollup = {
        makeSlug: acc.makeSlug,
        makeName: acc.makeName,
        isPopularMake: acc.isPopularMake,
        totalModels: 0,
        coveredModels: 0,
        healthyModels: 0,
        lowModels: 0,
        gapModels: 0,
        activeParts: 0,
        sellerIds: new Set()
      };
      makeRollupMap.set(acc.makeSlug, rollup);
    }
    if (acc.inCatalog) {
      rollup.totalModels += 1;
      if (supplyStatus === 'gap') rollup.gapModels += 1;
      else {
        rollup.coveredModels += 1;
        if (supplyStatus === 'low') rollup.lowModels += 1;
        else rollup.healthyModels += 1;
      }
    }
    rollup.activeParts += acc.activePartsCount;
    for (const sid of acc.activeSellerIds) rollup.sellerIds.add(sid);
  }

  const catalogRows = rows.filter(r => r.inCatalog);
  const uncataloguedModels = rows.length - catalogRows.length;
  const totalCatalogModels = catalogRows.length;
  const gapModels = catalogRows.filter(r => r.supplyStatus === 'gap').length;
  const lowSupplyModels = catalogRows.filter(r => r.supplyStatus === 'low').length;
  const healthyModels = catalogRows.filter(r => r.supplyStatus === 'covered').length;
  const coveredModels = healthyModels + lowSupplyModels;
  const coveragePercent = totalCatalogModels > 0
    ? Number(((coveredModels / totalCatalogModels) * 100).toFixed(1))
    : 0;

  const popularCatalogRows = catalogRows.filter(r => r.isPopularMake);
  const popularTotalModels = popularCatalogRows.length;
  const popularGapModels = popularCatalogRows.filter(r => r.supplyStatus === 'gap').length;
  const popularCoveredModels = popularTotalModels - popularGapModels;

  const makeSummaries = Array.from(makeRollupMap.values())
    .map(r => ({
      makeSlug: r.makeSlug,
      makeName: r.makeName,
      isPopularMake: r.isPopularMake,
      totalModels: r.totalModels,
      coveredModels: r.coveredModels,
      healthyModels: r.healthyModels,
      lowModels: r.lowModels,
      gapModels: r.gapModels,
      activeParts: r.activeParts,
      activeSellers: r.sellerIds.size,
      coveragePercent: r.totalModels > 0 ? Number(((r.coveredModels / r.totalModels) * 100).toFixed(1)) : 0
    }))
    .sort((a, b) => {
      if (a.isPopularMake !== b.isPopularMake) return a.isPopularMake ? -1 : 1;
      if (a.isPopularMake && b.isPopularMake) {
        return (POPULAR_MAKE_RANK.get(a.makeSlug) ?? 99) - (POPULAR_MAKE_RANK.get(b.makeSlug) ?? 99);
      }
      return a.makeName.localeCompare(b.makeName);
    });

  return {
    rows,
    makeSummaries,
    targetYearStart: safeStart,
    targetYearEnd: safeEnd,
    summary: {
      totalCatalogModels,
      uncataloguedModels,
      coveredModels,
      healthyModels,
      lowSupplyModels,
      gapModels,
      coveragePercent,
      popularTotalModels,
      popularCoveredModels,
      popularGapModels,
      totalActiveParts,
      totalPendingParts,
      activeSellersWithInventory: globalActiveSellers.size
    }
  };
}

const STATUS_PRIORITY_RANK = Object.freeze({
  gap: 0,
  low: 1,
  covered: 2
});

/**
 * Filters and sorts marketplace supply rows according to admin sales controls.
 */
export function filterAndSortSupplyRows(
  rows = [],
  {
    status = 'all',
    makeSlug = 'all',
    scope = 'all',
    missingYear = 'all',
    search = '',
    sort = 'gaps_first'
  } = {}
) {
  const normSearch = normalizeVehicleSearchText(search);
  const searchTokens = normSearch ? normSearch.split(' ').filter(Boolean) : [];
  const targetYearNum = missingYear !== 'all' && /^\d{4}$/.test(String(missingYear))
    ? Number(missingYear)
    : null;

  const filtered = (Array.isArray(rows) ? rows : []).filter(row => {
    if (scope === 'popular' && !row.isPopularMake) return false;
    if (makeSlug && makeSlug !== 'all' && row.makeSlug !== makeSlug) return false;

    if (status === 'gap' && row.supplyStatus !== 'gap') return false;
    if (status === 'low' && row.supplyStatus !== 'low') return false;
    if (status === 'covered' && row.supplyStatus !== 'covered') return false;
    if (status === 'has_supply' && row.supplyStatus === 'gap') return false;
    if (status === 'has_pending' && row.pendingPartsCount === 0) return false;
    if (status === 'has_demand' && row.demandRequestsCount === 0) return false;

    if (targetYearNum !== null) {
      if (row.coveredYears.includes(targetYearNum)) return false;
    }

    if (searchTokens.length > 0) {
      if (!searchTokens.every(tok => row.searchText.includes(tok))) return false;
    }

    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (sort === 'most_parts') {
      if (b.activePartsCount !== a.activePartsCount) return b.activePartsCount - a.activePartsCount;
      if (b.activeSellerCount !== a.activeSellerCount) return b.activeSellerCount - a.activeSellerCount;
      return `${a.makeName} ${a.modelName}`.localeCompare(`${b.makeName} ${b.modelName}`);
    }
    if (sort === 'most_sellers') {
      if (b.activeSellerCount !== a.activeSellerCount) return b.activeSellerCount - a.activeSellerCount;
      if (b.activePartsCount !== a.activePartsCount) return b.activePartsCount - a.activePartsCount;
      return `${a.makeName} ${a.modelName}`.localeCompare(`${b.makeName} ${b.modelName}`);
    }
    if (sort === 'fewest_sellers') {
      if (a.activeSellerCount !== b.activeSellerCount) return a.activeSellerCount - b.activeSellerCount;
      if (a.activePartsCount !== b.activePartsCount) return a.activePartsCount - b.activePartsCount;
      if (a.isPopularMake !== b.isPopularMake) return a.isPopularMake ? -1 : 1;
      return `${a.makeName} ${a.modelName}`.localeCompare(`${b.makeName} ${b.modelName}`);
    }
    if (sort === 'demand_first') {
      if (b.demandRequestsCount !== a.demandRequestsCount) return b.demandRequestsCount - a.demandRequestsCount;
      if (STATUS_PRIORITY_RANK[a.supplyStatus] !== STATUS_PRIORITY_RANK[b.supplyStatus]) {
        return STATUS_PRIORITY_RANK[a.supplyStatus] - STATUS_PRIORITY_RANK[b.supplyStatus];
      }
      if (a.isPopularMake !== b.isPopularMake) return a.isPopularMake ? -1 : 1;
      return `${a.makeName} ${a.modelName}`.localeCompare(`${b.makeName} ${b.modelName}`);
    }
    if (sort === 'alphabetical') {
      return `${a.makeName} ${a.modelName}`.localeCompare(`${b.makeName} ${b.modelName}`);
    }

    // Default: 'gaps_first' — zero-seller gaps & popular Egypt makes first, with buyer demand prioritized
    if (STATUS_PRIORITY_RANK[a.supplyStatus] !== STATUS_PRIORITY_RANK[b.supplyStatus]) {
      return STATUS_PRIORITY_RANK[a.supplyStatus] - STATUS_PRIORITY_RANK[b.supplyStatus];
    }
    if (b.demandRequestsCount !== a.demandRequestsCount) return b.demandRequestsCount - a.demandRequestsCount;
    if (a.isPopularMake !== b.isPopularMake) return a.isPopularMake ? -1 : 1;
    if (a.isPopularMake && b.isPopularMake && a.makeSlug !== b.makeSlug) {
      return (POPULAR_MAKE_RANK.get(a.makeSlug) ?? 99) - (POPULAR_MAKE_RANK.get(b.makeSlug) ?? 99);
    }
    if (a.activePartsCount !== b.activePartsCount) return a.activePartsCount - b.activePartsCount;
    return `${a.makeName} ${a.modelName}`.localeCompare(`${b.makeName} ${b.modelName}`);
  });

  return sorted;
}

/**
 * Serializes filtered marketplace supply rows into a formula-safe UTF-8 BOM CSV
 * for the sales team to act on missing car models and model years offline.
 */
export function buildSupplyModerationCsv(
  rows = [],
  { targetYearStart = DEFAULT_TARGET_YEAR_START, targetYearEnd = DEFAULT_TARGET_YEAR_END } = {}
) {
  const headers = [
    'Make',
    'Model',
    'Egypt Market Tier',
    'Supply Status',
    'Active Sellers',
    'Verified Sellers',
    'Active Parts',
    'Pending Parts',
    'Stock Units',
    'Buyer Requests',
    'Covered Years',
    `Missing Years (${targetYearStart}-${targetYearEnd})`,
    'Recommended Sales Action'
  ];

  const statusLabels = {
    gap: 'No Sellers (Gap)',
    low: 'Low Supply',
    covered: 'Covered'
  };

  const lines = (Array.isArray(rows) ? rows : []).map(row =>
    [
      row.makeName || '',
      row.modelName || '',
      row.isPopularMake ? 'Top 12 Egypt Make' : (row.inCatalog ? 'Standard Catalog' : 'Uncatalogued'),
      statusLabels[row.supplyStatus] || row.supplyStatus || '',
      row.activeSellerCount ?? 0,
      row.verifiedSellerCount ?? 0,
      row.activePartsCount ?? 0,
      row.pendingPartsCount ?? 0,
      row.activeStockUnits ?? 0,
      row.demandRequestsCount ?? 0,
      row.coveredYearsLabel || (row.unspecifiedYearActiveParts > 0 ? 'Unspecified' : 'None'),
      row.missingTargetYearsLabel || 'None',
      row.recommendedAction || ''
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return `\uFEFF${headers.map(escapeCsvCell).join(',')}\n${lines.join('\n')}`;
}
