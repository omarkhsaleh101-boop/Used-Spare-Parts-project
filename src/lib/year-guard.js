// Listing year guard: a part's years must fit its model generation.
//
// Live audit 2026-12-21: 374 Corolla E150 (2008-2013) and 214 Sunny N16
// listings carried year "2015-2027", so buyer year filters / fits-my-car
// matched cars the parts cannot fit. Generation ranges come from the
// vehicle catalog (LEGACY_MODEL_FAMILIES yearRanges); models without a
// known generation get universal sanity only.
//
// Rules:
// - Years must be >= 1980 and <= current year + 1 (next model year is
//   legitimately sold late in the year; anything beyond is a data error).
// - When the generation range is known, every listed year must fall
//   inside it (range max capped at current year + 1).
// Write paths block with a seller-facing error naming the correct range;
// read paths treat out-of-generation years as unknown for fitment, so
// existing wrong rows still display but never claim wrong fitment.

import { parseYearField, formatCompactYearField } from '../shared/ui/year-field.js';
import { getModelGenerationYearRange, getModelLabel } from '../features/listings/vehicle-catalog.js';

export const LISTING_YEAR_MIN = 1980;

export function maxListingYear(currentYear = new Date().getFullYear()) {
  return currentYear + 1;
}

/**
 * Assess a listing's year field against sanity + generation range.
 * Returns { ok, years, validYears, invalidYears, generation, error }
 * where error is an Egyptian-dialect seller-facing message or null.
 */
export function assessListingYears({ make = '', model = '', year = '' } = {}, { currentYear = new Date().getFullYear() } = {}) {
  const parsed = parseYearField(year);
  const generation = getModelGenerationYearRange(make, model);
  if (!parsed.isValid || !parsed.years.length) {
    return {
      ok: false, years: [], validYears: [], invalidYears: [], generation,
      error: parsed.error || 'سنة الصنع غير صالحة (year)'
    };
  }
  const cap = maxListingYear(currentYear);
  const genMax = generation ? Math.min(generation.max, cap) : null;
  const years = parsed.years.map(Number);
  const validYears = [];
  const invalidYears = [];
  for (const y of years) {
    const sane = y >= LISTING_YEAR_MIN && y <= cap;
    const inGeneration = !generation || (y >= generation.min && y <= genMax);
    (sane && inGeneration ? validYears : invalidYears).push(y);
  }
  let error = null;
  if (invalidYears.length) {
    const label = getModelLabel(make, model, 'ar') || model;
    if (generation && invalidYears.some(y => y < generation.min || y > generation.max)) {
      error = `سنوات الصنع مش مناسبة لجيل ${label} (${generation.min}-${genMax}). صحّح السنة أو اختار الجيل الصح (year)`;
    } else if (invalidYears.some(y => y > cap)) {
      error = `سنة الصنع ${Math.max(...invalidYears)} لسه مجتش. أقصى سنة مسموحة ${cap} (year)`;
    } else {
      error = `سنة الصنع لازم تكون من ${LISTING_YEAR_MIN} لحد ${cap} (year)`;
    }
  }
  return { ok: invalidYears.length === 0, years, validYears, invalidYears, generation, error };
}

/** Seller-facing validation error string, or null when years are fine. */
export function listingYearError(listing = {}, options = {}) {
  return assessListingYears(listing, options).error;
}

/** Years that may claim fitment for buyers (out-of-generation = unknown). */
export function fitmentYears(listing = {}, options = {}) {
  return assessListingYears(listing, options).validYears;
}

export function matchesListingYear(listing = {}, searchYear, options = {}) {
  const wanted = Number(String(searchYear ?? '').trim());
  if (!Number.isInteger(wanted)) return false;
  return fitmentYears(listing, options).includes(wanted);
}

/** Compact display label using only fitment-valid years ('' when none). */
export function fitmentYearLabel(listing = {}, options = {}) {
  const valid = fitmentYears(listing, options);
  return valid.length ? formatCompactYearField(valid) : '';
}

/**
 * Group year<->generation mismatches for admin: one entry per
 * seller+make+model with count, stored year values and an example id.
 * Listings may be raw rows (snake_case) or client objects.
 */
export function groupYearMismatches(listings = [], options = {}) {
  const groups = new Map();
  let total = 0;
  for (const listing of Array.isArray(listings) ? listings : []) {
    if (!listing || typeof listing !== 'object') continue;
    const make = listing.make || '';
    const model = listing.model || '';
    const assessed = assessListingYears({ make, model, year: listing.year }, options);
    if (assessed.ok) continue;
    // Unparseable/empty year is a different data problem; flag only
    // years that parse but contradict generation/sanity.
    if (!assessed.years.length) continue;
    total += 1;
    const sellerId = String(listing.seller_id ?? listing.sellerId ?? '').trim();
    const sellerName = String(listing.seller_name ?? listing.sellerName ?? '').trim();
    const key = `${sellerId || sellerName}|${make}|${model}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        sellerId, sellerName, make, model,
        generation: assessed.generation
          ? { min: assessed.generation.min, max: Math.min(assessed.generation.max, maxListingYear(options.currentYear ?? new Date().getFullYear())) }
          : null,
        count: 0, yearValues: new Set(), exampleId: listing.id || null,
        examplePartName: listing.part_name ?? listing.partName ?? ''
      };
      groups.set(key, group);
    }
    group.count += 1;
    group.yearValues.add(String(listing.year || '').trim());
  }
  return {
    total,
    groups: [...groups.values()]
      .map(g => ({ ...g, yearValues: [...g.yearValues].filter(Boolean).slice(0, 5) }))
      .sort((a, b) => b.count - a.count)
  };
}
