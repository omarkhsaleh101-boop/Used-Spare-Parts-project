/**
 * "عربيتي" — the buyer's explicitly saved car (make / model / year).
 *
 * Pure helper module: storage parse/validate, search prefill merging and
 * listing compatibility matching. No DOM access here; the UI lives in
 * saved-car-ui.js. The saved car is deliberately separate from the implicit
 * "last searched vehicle" (souq_last_vehicle_v1 in parts-search.js): it only
 * changes when the buyer explicitly saves, edits or removes it.
 *
 * Compatibility uses the exact same fields and matchers as parts search:
 * listing.make / listing.model / listing.year (year may be a single year, a
 * range like "2014-2019", or a comma list) via matchesVehicleMake,
 * matchesVehicleModel and matchesYear.
 */
import {
  VEHICLE_YEAR_MAX,
  VEHICLE_YEAR_MIN,
  formatVehicleDisplay,
  matchesVehicleMake,
  matchesVehicleModel,
  resolveCanonicalMake,
  resolveCanonicalModel
} from '../listings/vehicle-catalog.js';
import { toAsciiDigits } from '../../shared/ui/year-field.js';
import { matchesListingYear } from '../../lib/year-guard.js';

export const SAVED_CAR_STORAGE_KEY = 'souq_saved_car_v1';
export const SAVED_CAR_CHANGED_EVENT = 'souq-saved-car-changed';
// URL flag for the "يناسب عربيتي" listing filter, e.g. /listing_page?myCar=1
export const SAVED_CAR_FILTER_PARAM = 'myCar';
// Supabase auth session storage key (see src/shared/lib/supabase.js). عربيتي is a
// logged-in-only feature: guests never see the bar and never get saved-car
// prefill/filtering, even if an old saved car is still in localStorage.
export const AUTH_STORAGE_KEY = 'souq_alasli_supabase_auth';

function getDefaultStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function normalizeSavedCarYear(rawYear) {
  const text = toAsciiDigits(String(rawYear ?? '')).trim();
  if (!text || text.toLowerCase() === 'all') return '';
  if (!/^\d{4}$/.test(text)) return null;
  const yearNum = Number(text);
  if (yearNum < VEHICLE_YEAR_MIN || yearNum > VEHICLE_YEAR_MAX) return null;
  return text;
}

/**
 * Validates raw input against the existing vehicle catalog and returns the
 * canonical saved car `{ make, model, year }` (slugs + 4-digit year string),
 * or null when it cannot be trusted:
 * - make is required and must resolve to a catalog make (slug, Arabic or
 *   English name all accepted, stored as the slug).
 * - model is optional, but when present it must resolve within that make
 *   (a legacy family like "النترا" + a year refines to its generation).
 * - year is optional, but when present it must be a single year inside the
 *   catalog year range (Arabic digits accepted).
 */
export function normalizeSavedCar(input) {
  if (!input || typeof input !== 'object') return null;

  const make = resolveCanonicalMake(input.make);
  if (!make) return null;

  const year = normalizeSavedCarYear(input.year);
  if (year === null) return null;

  const rawModel = String(input.model ?? '').trim();
  let model = '';
  if (rawModel && rawModel.toLowerCase() !== 'all') {
    const resolved = resolveCanonicalModel(make.slug, rawModel, {
      year: year || null,
      inferGenerationFromYear: Boolean(year)
    });
    if (!resolved) return null;
    model = resolved.isLegacyFamily
      ? (resolved.family.legacySlugs[0] || '')
      : resolved.model.slug;
    if (!model) return null;
  }

  return { make: make.slug, model, year };
}

/** Parses a stored JSON string (or an already-parsed object) into a saved car. */
export function parseSavedCar(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return normalizeSavedCar(raw);
  try {
    return normalizeSavedCar(JSON.parse(String(raw)));
  } catch {
    return null;
  }
}

/**
 * True when localStorage holds a non-anonymous, unexpired Supabase session.
 * Mirrors the buyer-account boot check; an expired session counts as guest.
 */
export function hasLoggedInSession(storage = getDefaultStorage(), nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!storage || typeof storage.getItem !== 'function') return false;
  try {
    const raw = storage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    const session = parsed && (parsed.user ? parsed : (parsed.currentSession || null));
    const user = session && session.user ? session.user : null;
    if (!user || user.is_anonymous) return false;
    const expiresAt = Number(session.expires_at);
    if (Number.isFinite(expiresAt) && expiresAt > 0 && expiresAt <= nowSeconds) return false;
    return true;
  } catch {
    return false;
  }
}

export function loadSavedCar(storage = getDefaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    return parseSavedCar(storage.getItem(SAVED_CAR_STORAGE_KEY));
  } catch {
    return null;
  }
}

/**
 * Persists the car after validation. Returns the normalized car, or null
 * (and writes nothing) when the input is invalid.
 */
export function saveSavedCar(car, storage = getDefaultStorage()) {
  const normalized = normalizeSavedCar(car);
  if (!normalized) return null;
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(SAVED_CAR_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore quota/private-mode storage errors; the car still applies now.
    }
  }
  return normalized;
}

export function clearSavedCar(storage = getDefaultStorage()) {
  if (storage && typeof storage.removeItem === 'function') {
    try {
      storage.removeItem(SAVED_CAR_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  return null;
}

export function savedCarLabel(car, lang) {
  const normalized = normalizeSavedCar(car);
  if (!normalized) return '';
  return formatVehicleDisplay(normalized, lang);
}

export function isSameSavedCar(a, b) {
  const left = normalizeSavedCar(a);
  const right = normalizeSavedCar(b);
  if (!left || !right) return false;
  return left.make === right.make && left.model === right.model && left.year === right.year;
}

/**
 * Prefill merge for search vehicle filters: explicit/current values always
 * win, the saved car only fills the blanks. When the current make differs
 * from the saved car's make, the saved model/year are not carried over
 * (they would not belong to that make).
 */
export function savedCarPrefill(car, current = {}) {
  const normalized = normalizeSavedCar(car);
  const cur = {
    make: String(current?.make ?? '').trim(),
    model: String(current?.model ?? '').trim(),
    year: String(current?.year ?? '').trim()
  };
  if (!normalized) return cur;
  if (!cur.make) {
    return {
      make: normalized.make,
      model: cur.model || normalized.model,
      year: cur.year || normalized.year
    };
  }
  const curMake = resolveCanonicalMake(cur.make);
  if (curMake && curMake.slug === normalized.make) {
    return {
      make: cur.make,
      model: cur.model || normalized.model,
      year: cur.year || normalized.year
    };
  }
  return cur;
}

/**
 * True when a listing fits the saved car, using the same make/model/year
 * compatibility rules as filterParts. Fields the buyer did not save
 * (model/year) do not constrain the match; a listing missing a constrained
 * field does not claim to fit.
 */
export function listingFitsSavedCar(listing, car) {
  const normalized = normalizeSavedCar(car);
  if (!normalized || !listing || typeof listing !== 'object') return false;
  if (!matchesVehicleMake(listing.make, normalized.make)) return false;
  if (normalized.model && !matchesVehicleModel(listing.make, listing.model, normalized.make, normalized.model)) {
    return false;
  }
  if (normalized.year && !matchesListingYear(listing, normalized.year)) return false;
  return true;
}

/**
 * Applies the "يناسب عربيتي" filter and reports both sides of the count so
 * the UI can always show how much was hidden (never silently hide all).
 * Without a valid saved car the list is returned untouched.
 */
export function filterListingsForSavedCar(listings, car) {
  const list = Array.isArray(listings) ? listings : [];
  const normalized = normalizeSavedCar(car);
  if (!normalized) {
    return { listings: list, matched: list.length, total: list.length, applied: false };
  }
  const matchedListings = list.filter(item => listingFitsSavedCar(item, normalized));
  return {
    listings: matchedListings,
    matched: matchedListings.length,
    total: list.length,
    applied: true
  };
}

export function normalizeSavedCarFilterFlag(raw) {
  if (raw === true || raw === 1) return true;
  const text = String(raw ?? '').trim().toLowerCase();
  return text === '1' || text === 'true' || text === 'yes';
}

/**
 * The saved car as benefits may use it: only for logged-in users. Guests get
 * null (no prefill, no fits-my-car filter) and the stored car is left
 * untouched, so it works again if the same person logs back in.
 */
export function loadSavedCarForLoggedInUser(storage = getDefaultStorage()) {
  const store = storage || getDefaultStorage();
  if (!hasLoggedInSession(store)) return null;
  return loadSavedCar(store);
}

/**
 * Editable add-car draft from the buyer's last searched vehicle
 * (souq_last_vehicle_v1). Returns a normalized car or null; never saves —
 * the buyer reviews it in the profile form and confirms with the save click.
 */
export function savedCarDraftFromLastSearch(lastVehicle) {
  return normalizeSavedCar(lastVehicle);
}
