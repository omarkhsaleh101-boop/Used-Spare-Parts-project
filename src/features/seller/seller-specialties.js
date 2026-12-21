/**
 * Shared Seller Stocked Vehicles (Makes, Models & Years) Helpers
 * Dynamically derives, normalizes, validates, formats, and matches seller
 * vehicle coverage from verified & active marketplace listings against the
 * canonical Egyptian vehicle catalog.
 */

import {
  getAllMakes,
  getMakeBySlug,
  getModelsForMake,
  normalizeVehicleSearchText,
  resolveCanonicalMake,
  resolveCanonicalModel
} from '../listings/vehicle-catalog.js';
import { fitmentYears } from '../../lib/year-guard.js';
import { getModelGenerationYearRange } from '../listings/vehicle-catalog.js';

const MAX_STOCKED_MAKES = 65;
const MAX_STOCKED_MODELS_TOTAL = 250;
const MIN_VEHICLE_YEAR = 1950;
const MAX_VEHICLE_YEAR = new Date().getFullYear() + 2;

function toAsciiDigits(str) {
  return String(str ?? '')
    .replace(/[٠-٩]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, ch => String(ch.charCodeAt(0) - 0x06f0));
}

/**
 * Extracts sorted unique valid 4-digit car model years from a listing's `year` string.
 * Supports single years ("2021"), comma/space-separated years ("2019, 2020, 2021"),
 * and ranges ("2015-2019", "2015 – 2019").
 */
export function extractListingYears(yearValue) {
  const raw = toAsciiDigits(yearValue).trim();
  if (!raw) return [];

  const yearSet = new Set();

  // First match explicit ranges like 2014-2019 or 2014 – 2019
  const rangeRegex = /\b((?:19|20)\d{2})\s*[-–—~]\s*((?:19|20)\d{2})\b/g;
  let match;
  while ((match = rangeRegex.exec(raw)) !== null) {
    const start = Number.parseInt(match[1], 10);
    const end = Number.parseInt(match[2], 10);
    if (!Number.isInteger(start) || !Number.isInteger(end)) continue;
    const lo = Math.max(MIN_VEHICLE_YEAR, Math.min(start, end));
    const hi = Math.min(MAX_VEHICLE_YEAR, Math.max(start, end));
    if (hi - lo <= 40) {
      for (let y = lo; y <= hi; y += 1) {
        yearSet.add(y);
      }
    } else {
      if (lo >= MIN_VEHICLE_YEAR && lo <= MAX_VEHICLE_YEAR) yearSet.add(lo);
      if (hi >= MIN_VEHICLE_YEAR && hi <= MAX_VEHICLE_YEAR) yearSet.add(hi);
    }
  }

  // Also match standalone 4-digit years
  const singleRegex = /\b((?:19|20)\d{2})\b/g;
  while ((match = singleRegex.exec(raw)) !== null) {
    const yr = Number.parseInt(match[1], 10);
    if (Number.isInteger(yr) && yr >= MIN_VEHICLE_YEAR && yr <= MAX_VEHICLE_YEAR) {
      yearSet.add(yr);
    }
  }

  return Array.from(yearSet).sort((a, b) => a - b);
}

/**
 * Formats an array of numeric years into a compact human-readable range string.
 * Examples:
 *  - [2021] -> "2021"
 *  - [2018, 2019, 2020, 2021] -> "2018–2021"
 *  - [2015, 2016, 2019, 2021, 2022] -> "2015–2016, 2019, 2021–2022"
 */
export function formatVehicleYearsLabel(years = [], lang = 'ar') {
  const unique = Array.from(new Set(
    (Array.isArray(years) ? years : [])
      .map(y => Number.parseInt(String(y), 10))
      .filter(y => Number.isInteger(y) && y >= MIN_VEHICLE_YEAR && y <= MAX_VEHICLE_YEAR)
  )).sort((a, b) => a - b);

  if (unique.length === 0) return '';

  const segments = [];
  let start = unique[0];
  let prev = unique[0];

  for (let i = 1; i < unique.length; i += 1) {
    const cur = unique[i];
    if (cur === prev + 1) {
      prev = cur;
    } else {
      segments.push(start === prev ? String(start) : `${start}–${prev}`);
      start = cur;
      prev = cur;
    }
  }
  segments.push(start === prev ? String(start) : `${start}–${prev}`);

  const isEn = String(lang || 'ar').toLowerCase().startsWith('en');
  const sep = isEn ? ', ' : '، ';
  if (segments.length <= 3) return segments.join(sep);
  return `${segments.slice(0, 3).join(sep)} +${segments.length - 3}`;
}

/**
 * Returns true strictly when a listing is verified (approved) and active on the marketplace.
 */
export function isVerifiedActiveListing(listing = {}) {
  if (!listing || typeof listing !== 'object') return false;
  const status = String(listing.status ?? '').trim().toLowerCase();
  if (status !== 'approved') return false;
  if (listing.is_available === false || listing.isAvailable === false) return false;

  const tracksInventory = Boolean(listing.track_inventory ?? listing.trackInventory);
  if (tracksInventory) {
    const qty = Number(listing.quantity ?? 1);
    const reserved = Number(listing.reserved_quantity ?? listing.reservedQuantity ?? 0);
    if (Number.isFinite(qty) && Number.isFinite(reserved) && qty - reserved <= 0) {
      return false;
    }
  }
  return true;
}

/**
 * Normalizes and validates seller stocked makes & optional models against the canonical catalog.
 * - Unknown make/model values are safely ignored.
 * - Any valid model automatically includes its parent make in `stockedMakes`.
 * - Empty model arrays are omitted from `stockedModels` (meaning "all models for that make").
 */
export function normalizeSellerStockedVehicles({ stockedMakes = [], stockedModels = {} } = {}) {
  const makeSet = new Set();
  const normalizedModels = {};
  let totalModels = 0;

  if (Array.isArray(stockedMakes)) {
    for (const rawMake of stockedMakes) {
      if (makeSet.size >= MAX_STOCKED_MAKES) break;
      const canonical = resolveCanonicalMake(rawMake);
      if (canonical?.slug) {
        makeSet.add(canonical.slug);
      }
    }
  }

  if (stockedModels && typeof stockedModels === 'object' && !Array.isArray(stockedModels)) {
    for (const [rawMakeKey, rawModelList] of Object.entries(stockedModels)) {
      if (!Array.isArray(rawModelList) || rawModelList.length === 0) continue;
      const canonicalMake = resolveCanonicalMake(rawMakeKey);
      if (!canonicalMake?.slug) continue;

      if (!makeSet.has(canonicalMake.slug)) {
        if (makeSet.size >= MAX_STOCKED_MAKES) continue;
        makeSet.add(canonicalMake.slug);
      }

      const validModelSet = new Set();
      for (const rawModel of rawModelList) {
        if (totalModels >= MAX_STOCKED_MODELS_TOTAL) break;
        const resolved = resolveCanonicalModel(canonicalMake.slug, rawModel);
        const slugsToAdd = resolved?.model?.slug
          ? [resolved.model.slug]
          : (Array.isArray(resolved?.family?.memberSlugs) ? resolved.family.memberSlugs : []);
        for (const modelSlug of slugsToAdd) {
          if (totalModels >= MAX_STOCKED_MODELS_TOTAL) break;
          if (modelSlug && !validModelSet.has(modelSlug)) {
            validModelSet.add(modelSlug);
            totalModels += 1;
          }
        }
      }

      if (validModelSet.size > 0) {
        normalizedModels[canonicalMake.slug] = Array.from(validModelSet);
      }
    }
  }

  return {
    stockedMakes: Array.from(makeSet),
    stockedModels: normalizedModels
  };
}

/**
 * Dynamically derives a seller's cars, models, and years strictly from their
 * verified (`status === 'approved'`) and active (`is_available !== false`) listings.
 *
 * Returns:
 *  - `stockedMakes`: string[] of canonical make slugs (sorted by partsCount desc)
 *  - `stockedModels`: Record<makeSlug, string[]> of canonical model slugs
 *  - `stockedVehicles`: Array<{
 *      makeSlug, makeEn, makeAr, partsCount, years: number[],
 *      models: Array<{ modelSlug, modelEn, modelAr, years: number[], partsCount }>
 *    }>
 */
export function deriveSellerVehiclesFromListings(listings = [], { requireVerifiedActive = true } = {}) {
  const makeBuckets = new Map();

  for (const listing of Array.isArray(listings) ? listings : []) {
    if (requireVerifiedActive && !isVerifiedActiveListing(listing)) continue;

    const canonicalMake = resolveCanonicalMake(listing?.make || '');
    if (!canonicalMake?.slug) continue;
    const makeSlug = canonicalMake.slug;

    let makeBucket = makeBuckets.get(makeSlug);
    if (!makeBucket) {
      if (makeBuckets.size >= MAX_STOCKED_MAKES) continue;
      makeBucket = {
        makeSlug,
        makeEn: canonicalMake.en || makeSlug,
        makeAr: canonicalMake.ar || canonicalMake.en || makeSlug,
        partsCount: 0,
        years: new Set(),
        models: new Map()
      };
      makeBuckets.set(makeSlug, makeBucket);
    }

    makeBucket.partsCount += 1;
    const years = fitmentYears(listing);
    for (const yr of years) makeBucket.years.add(yr);

    const rawModel = String(listing?.model || '').trim();
    if (!rawModel) continue;

    const resolvedModel = resolveCanonicalModel(makeSlug, rawModel);
    const catalogModels = getModelsForMake(makeSlug) || [];
    const modelBySlug = new Map(catalogModels.map(m => [m.slug, m]));

    let matchedModelEntries = [];
    if (resolvedModel?.model?.slug) {
      const catalogEntry = modelBySlug.get(resolvedModel.model.slug) || resolvedModel.model;
      matchedModelEntries = [catalogEntry];
    } else if (Array.isArray(resolvedModel?.family?.memberSlugs)) {
      const ranges = Array.isArray(resolvedModel.family.yearRanges) ? resolvedModel.family.yearRanges : [];
      if (years.length > 0 && ranges.length > 0) {
        const matchedSlugs = new Set();
        for (const yr of years) {
          for (const r of ranges) {
            const minYr = r.min ?? r.from ?? 0;
            const maxYr = r.max ?? r.to ?? 9999;
            if (yr >= minYr && yr <= maxYr && r.slug) {
              matchedSlugs.add(r.slug);
            }
          }
        }
        const slugsToUse = matchedSlugs.size > 0
          ? Array.from(matchedSlugs)
          : resolvedModel.family.memberSlugs;
        matchedModelEntries = slugsToUse.map(slug => modelBySlug.get(slug)).filter(Boolean);
      } else {
        matchedModelEntries = resolvedModel.family.memberSlugs
          .map(slug => modelBySlug.get(slug))
          .filter(Boolean);
      }
    }

    for (const modelEntry of matchedModelEntries) {
      if (!modelEntry?.slug) continue;
      let modelBucket = makeBucket.models.get(modelEntry.slug);
      if (!modelBucket) {
        modelBucket = {
          modelSlug: modelEntry.slug,
          modelEn: modelEntry.en || modelEntry.slug,
          modelAr: modelEntry.ar || modelEntry.en || modelEntry.slug,
          years: new Set(),
          partsCount: 0
        };
        makeBucket.models.set(modelEntry.slug, modelBucket);
      }
      modelBucket.partsCount += 1;
      const genRange = getModelGenerationYearRange(makeSlug, modelEntry.slug);
      for (const yr of years) {
        if (!genRange || (yr >= genRange.min && yr <= genRange.max)) modelBucket.years.add(yr);
      }
    }
  }

  const stockedVehicles = Array.from(makeBuckets.values())
    .sort((a, b) => {
      if (b.partsCount !== a.partsCount) return b.partsCount - a.partsCount;
      return a.makeEn.localeCompare(b.makeEn);
    })
    .map(bucket => {
      const models = Array.from(bucket.models.values())
        .sort((a, b) => {
          if (b.partsCount !== a.partsCount) return b.partsCount - a.partsCount;
          return a.modelEn.localeCompare(b.modelEn);
        })
        .map(m => ({
          modelSlug: m.modelSlug,
          modelEn: m.modelEn,
          modelAr: m.modelAr,
          years: Array.from(m.years).sort((a, b) => a - b),
          partsCount: m.partsCount
        }));
      return {
        makeSlug: bucket.makeSlug,
        makeEn: bucket.makeEn,
        makeAr: bucket.makeAr,
        partsCount: bucket.partsCount,
        years: Array.from(bucket.years).sort((a, b) => a - b),
        models
      };
    });

  const stockedMakes = stockedVehicles.map(v => v.makeSlug);
  const stockedModels = {};
  for (const v of stockedVehicles) {
    if (v.models.length > 0) {
      stockedModels[v.makeSlug] = v.models.map(m => m.modelSlug);
    }
  }

  return {
    stockedMakes,
    stockedModels,
    stockedVehicles
  };
}

/**
 * Returns structured bilingual display entries for a seller's stocked makes & optional models.
 */
export function getSellerSpecialtyEntries({ stockedMakes = [], stockedModels = {} } = {}, lang = 'ar') {
  const normalized = normalizeSellerStockedVehicles({ stockedMakes, stockedModels });
  const isEn = String(lang || 'ar').toLowerCase().startsWith('en');

  return normalized.stockedMakes
    .map(makeSlug => {
      const makeEntry = getMakeBySlug(makeSlug);
      if (!makeEntry) return null;
      const selectedModelSlugs = normalized.stockedModels[makeSlug] || [];
      const catalogModels = getModelsForMake(makeSlug) || [];
      const modelBySlug = new Map(catalogModels.map(m => [m.slug, m]));
      const models = selectedModelSlugs
        .map(slug => modelBySlug.get(slug))
        .filter(Boolean)
        .map(m => ({
          slug: m.slug,
          en: m.en,
          ar: m.ar,
          label: isEn ? m.en : m.ar,
          years: [],
          yearLabel: '',
          partsCount: 0
        }));

      return {
        makeSlug: makeEntry.slug,
        makeEn: makeEntry.en,
        makeAr: makeEntry.ar,
        makeLabel: isEn ? makeEntry.en : makeEntry.ar,
        partsCount: 0,
        years: [],
        yearLabel: '',
        models,
        allModels: models.length === 0
      };
    })
    .filter(Boolean);
}

/**
 * Returns rich localized vehicle entries (Make + Model + Years + PartsCount) from a seller payload.
 * Prefers dynamic `stockedVehicles` derived from verified active listings, with safe fallback
 * to legacy `stockedMakes`/`stockedModels` when `stockedVehicles` is absent.
 */
export function getSellerVehicleDisplayEntries(seller = {}, lang = 'ar') {
  const isEn = String(lang || 'ar').toLowerCase().startsWith('en');
  const rawVehicles = Array.isArray(seller?.stockedVehicles)
    ? seller.stockedVehicles
    : (Array.isArray(seller?.stocked_vehicles) ? seller.stocked_vehicles : null);

  if (Array.isArray(rawVehicles)) {
    return rawVehicles
      .map(entry => {
        if (!entry || typeof entry !== 'object') return null;
        const catalogMake = getMakeBySlug(entry.makeSlug) || resolveCanonicalMake(entry.makeSlug || entry.makeEn || entry.makeAr || '');
        const makeSlug = catalogMake?.slug || String(entry.makeSlug || '').trim();
        if (!makeSlug) return null;
        const makeEn = catalogMake?.en || entry.makeEn || makeSlug;
        const makeAr = catalogMake?.ar || entry.makeAr || makeEn;
        const catalogModels = getModelsForMake(makeSlug) || [];
        const modelBySlug = new Map(catalogModels.map(m => [m.slug, m]));

        const models = (Array.isArray(entry.models) ? entry.models : [])
          .map(m => {
            if (!m || typeof m !== 'object') return null;
            const slug = String(m.modelSlug || m.slug || '').trim();
            if (!slug) return null;
            const catalogModel = modelBySlug.get(slug);
            const en = catalogModel?.en || m.modelEn || m.en || slug;
            const ar = catalogModel?.ar || m.modelAr || m.ar || en;
            const years = Array.isArray(m.years)
              ? m.years.map(y => Number.parseInt(String(y), 10)).filter(y => Number.isInteger(y)).sort((a, b) => a - b)
              : [];
            return {
              slug,
              en,
              ar,
              label: isEn ? en : ar,
              years,
              yearLabel: formatVehicleYearsLabel(years, lang),
              partsCount: Math.max(0, Number(m.partsCount) || 0)
            };
          })
          .filter(Boolean);

        const makeYears = Array.isArray(entry.years)
          ? entry.years.map(y => Number.parseInt(String(y), 10)).filter(y => Number.isInteger(y)).sort((a, b) => a - b)
          : [];

        return {
          makeSlug,
          makeEn,
          makeAr,
          makeLabel: isEn ? makeEn : makeAr,
          partsCount: Math.max(0, Number(entry.partsCount) || 0),
          years: makeYears,
          yearLabel: formatVehicleYearsLabel(makeYears, lang),
          models,
          allModels: models.length === 0
        };
      })
      .filter(Boolean);
  }

  return getSellerSpecialtyEntries({
    stockedMakes: seller?.stockedMakes || seller?.stocked_makes || [],
    stockedModels: seller?.stockedModels || seller?.stocked_models || {}
  }, lang);
}

/**
 * Builds a concise human-readable summary string (e.g. for dropdown hints or compact tables).
 */
export function formatSellerSpecialtiesSummary(
  seller = {},
  { lang = 'en', maxMakes = 3, maxModelsPerMake = 2 } = {}
) {
  const entries = getSellerVehicleDisplayEntries(seller, lang);
  if (entries.length === 0) return '';

  const isEn = String(lang || 'en').toLowerCase().startsWith('en');
  const sep = isEn ? ', ' : '، ';
  const visible = entries.slice(0, maxMakes).map(entry => {
    if (entry.allModels) {
      return entry.yearLabel ? `${entry.makeLabel} (${entry.yearLabel})` : entry.makeLabel;
    }
    const shownModels = entry.models.slice(0, maxModelsPerMake).map(m => (
      m.yearLabel ? `${m.label} ${m.yearLabel}` : m.label
    ));
    const remainingModels = entry.models.length - shownModels.length;
    const suffix = remainingModels > 0 ? ` +${remainingModels}` : '';
    return `${entry.makeLabel} (${shownModels.join(sep)}${suffix})`;
  });

  const remainingMakes = entries.length - visible.length;
  if (remainingMakes > 0) {
    visible.push(`+${remainingMakes}`);
  }
  return visible.join(sep);
}

/**
 * Returns combined bilingual search tokens (makes, models, and years) for filtering sellers.
 */
export function buildSellerSpecialtiesSearchText(seller = {}) {
  const entries = getSellerVehicleDisplayEntries(seller, 'en');
  if (entries.length === 0) return '';
  const parts = [];
  for (const entry of entries) {
    parts.push(entry.makeSlug, entry.makeEn, entry.makeAr);
    for (const yr of entry.years || []) parts.push(String(yr));
    for (const model of entry.models) {
      parts.push(model.slug, model.en, model.ar);
      for (const yr of model.years || []) parts.push(String(yr));
    }
  }
  return parts.join(' ');
}

/**
 * Checks whether a seller's active vehicles match a custom request's free-text `car_details`.
 */
export function doesSellerMatchCarDetails(seller = {}, carDetails = '') {
  const normCar = normalizeVehicleSearchText(carDetails);
  if (!normCar) return false;
  const entries = getSellerVehicleDisplayEntries(seller, 'en');
  if (entries.length === 0) return false;

  for (const entry of entries) {
    const makeTokens = [entry.makeEn, entry.makeAr, entry.makeSlug]
      .map(t => normalizeVehicleSearchText(t))
      .filter(t => t.length >= 2);
    const makeMatched = makeTokens.some(token => normCar.includes(token));
    if (makeMatched) {
      if (entry.allModels) return true;
      const modelMatched = entry.models.some(m => {
        const modelTokens = [m.en, m.ar, m.slug]
          .map(t => normalizeVehicleSearchText(t))
          .filter(t => t.length >= 2);
        return modelTokens.some(token => normCar.includes(token));
      });
      return modelMatched || makeMatched;
    }
  }
  return false;
}

export { getAllMakes, getModelsForMake };
