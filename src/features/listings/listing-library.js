/**
 * Buyer listing library: favourites, recently viewed, compare tray and
 * share links for Souq Al-Asli listings.
 *
 * Pure / storage-injectable helpers only — no DOM access. The listing page
 * owns rendering; this module owns the persisted shape. Snapshots are a
 * strict whitelist (display fields + the taxonomy/vehicle fields compare
 * grouping needs): seller phone / contact details are never stored, even
 * if the source listing object carries them.
 *
 * Every function accepts an optional storage object ({ getItem, setItem,
 * removeItem }) so tests (and non-browser hosts) can inject their own;
 * in the browser it defaults to window.localStorage. Corrupt or
 * hand-edited stored JSON is tolerated: bad entries are dropped, never
 * thrown back at the caller.
 */
import {
  formatVehicleDisplay,
  normalizeVehicleSearchText,
  resolveCanonicalMake,
  resolveCanonicalModel
} from './vehicle-catalog.js';

export const FAVOURITE_LISTINGS_STORAGE_KEY = 'souq_favourite_listings_v1';
export const RECENTLY_VIEWED_LISTINGS_STORAGE_KEY = 'souq_recently_viewed_listings_v1';
export const COMPARE_LISTINGS_STORAGE_KEY = 'souq_compare_listings_v1';

export const FAVOURITE_LISTINGS_CAP = 100;
export const RECENTLY_VIEWED_LISTINGS_CAP = 12;
export const COMPARE_LISTINGS_CAP = 3;

function getDefaultStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === 'function') return storage;
  return getDefaultStorage();
}

function cleanText(value, maxLength) {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLength ? text.slice(0, maxLength).trimEnd() : text;
}

function cleanPhotoUrl(value) {
  const url = String(value ?? '').trim();
  if (!url || url.length > 1000) return '';
  // Real photos are https uploads or same-origin paths; never persist
  // javascript:/data: payloads from a tampered listing object.
  if (/^https?:\/\/[^/\s]+/i.test(url)) return url;
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  return '';
}

function firstPhoto(item) {
  const candidates = [
    item.photo,
    item.image,
    item.thumbnail,
    Array.isArray(item.photo_urls) ? item.photo_urls[0] : '',
    Array.isArray(item.photos) ? item.photos[0] : '',
    Array.isArray(item.images) ? item.images[0] : ''
  ];
  for (const candidate of candidates) {
    const url = cleanPhotoUrl(
      candidate && typeof candidate === 'object' ? (candidate.url || candidate.src) : candidate
    );
    if (url) return url;
  }
  return '';
}

function cleanPrice(value) {
  const price = Number(value);
  // Optional-price listings store null ("السعر عند التواصل"), never 0.
  return Number.isFinite(price) && price > 0 ? price : null;
}

function cleanWarrantyDays(value) {
  const days = Math.round(Number(value));
  // No invented default: unstated warranty stays null so the UI can show
  // only what the seller actually declared on the listing.
  if (!Number.isFinite(days) || days <= 0) return null;
  return Math.min(365, days);
}

/**
 * Whitelisted display snapshot of a listing/card item, or null when the
 * item has no usable id. Accepts both raw listing rows (part_name,
 * photo_urls, seller_name, …) and card view items (title/partName, photo,
 * sellerName, vehicleLabel, …). Phone/contact fields are deliberately
 * not copied.
 */
export function sanitizeListingSnapshot(item) {
  if (!item || typeof item !== 'object') return null;
  const id = cleanText(item.id, 120);
  if (!id) return null;

  const make = cleanText(item.make, 60);
  const model = cleanText(item.model, 80);
  const year = cleanText(item.year, 30);
  const vehicleLabel = cleanText(item.vehicleLabel, 100) ||
    cleanText(formatVehicleDisplay({ make, model, year, lang: 'ar' }), 100);

  return {
    id,
    title: cleanText(item.title || item.partName || item.part_name || item.name, 160),
    price: cleanPrice(item.price),
    photo: firstPhoto(item),
    sellerName: cleanText(
      item.sellerName || item.seller_name || item.store_name || item.sellerDisplayName,
      100
    ),
    vehicleLabel,
    warrantyDays: cleanWarrantyDays(item.warrantyDays ?? item.warranty_days),
    conditionLabel: cleanText(
      item.conditionLabel || item.condition_label || item.condition,
      60
    ),
    location: cleanText(
      item.location || item.sellerLocation || item.seller_location || item.governorate,
      100
    ),
    // Taxonomy/vehicle identity, kept only so compare grouping still works
    // after a reload. Not display copy, never contact data.
    make,
    model,
    category: cleanText(item.category, 80),
    subcategory: cleanText(item.subcategory || item.part, 80)
  };
}

function loadSnapshots(key, cap, storage) {
  const store = resolveStorage(storage);
  if (!store) return [];
  let parsed;
  try {
    const raw = store.getItem(key);
    if (!raw) return [];
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set();
  const items = [];
  for (const entry of parsed) {
    const snapshot = sanitizeListingSnapshot(entry);
    if (!snapshot || seen.has(snapshot.id)) continue;
    seen.add(snapshot.id);
    items.push(snapshot);
    if (items.length >= cap) break;
  }
  return items;
}

function saveSnapshots(key, items, storage) {
  const store = resolveStorage(storage);
  if (store && typeof store.setItem === 'function') {
    try {
      store.setItem(key, JSON.stringify(items));
    } catch {
      // Quota / private mode: the in-memory result still applies now.
    }
  }
  return items;
}

function clearSnapshots(key, storage) {
  const store = resolveStorage(storage);
  if (store && typeof store.removeItem === 'function') {
    try {
      store.removeItem(key);
    } catch {
      // Ignore storage errors.
    }
  }
  return [];
}

function idOf(itemOrId) {
  if (itemOrId && typeof itemOrId === 'object') return cleanText(itemOrId.id, 120);
  return cleanText(itemOrId, 120);
}

/* ------------------------------------------------------------------ */
/* Favourites                                                          */
/* ------------------------------------------------------------------ */

export function loadFavouriteListings(storage) {
  return loadSnapshots(FAVOURITE_LISTINGS_STORAGE_KEY, FAVOURITE_LISTINGS_CAP, storage);
}

export function isFavouriteListing(itemOrId, storage) {
  const id = idOf(itemOrId);
  if (!id) return false;
  return loadFavouriteListings(storage).some(item => item.id === id);
}

/**
 * Adds the listing to the front of favourites, or removes it when already
 * favourited. Beyond the cap the oldest favourites drop off the end.
 * Returns { items, added, isFavourite }.
 */
export function toggleFavouriteListing(item, storage) {
  const snapshot = sanitizeListingSnapshot(item);
  const current = loadFavouriteListings(storage);
  if (!snapshot) return { items: current, added: false, isFavourite: false };
  const exists = current.some(entry => entry.id === snapshot.id);
  const items = exists
    ? current.filter(entry => entry.id !== snapshot.id)
    : [snapshot, ...current].slice(0, FAVOURITE_LISTINGS_CAP);
  saveSnapshots(FAVOURITE_LISTINGS_STORAGE_KEY, items, storage);
  return { items, added: !exists, isFavourite: !exists };
}

export function clearFavouriteListings(storage) {
  return clearSnapshots(FAVOURITE_LISTINGS_STORAGE_KEY, storage);
}

/* ------------------------------------------------------------------ */
/* Recently viewed                                                     */
/* ------------------------------------------------------------------ */

export function loadRecentlyViewedListings(storage) {
  return loadSnapshots(
    RECENTLY_VIEWED_LISTINGS_STORAGE_KEY,
    RECENTLY_VIEWED_LISTINGS_CAP,
    storage
  );
}

/**
 * Records a viewed listing at the front, de-duplicated by id and capped.
 * Returns the updated list (unchanged when the item has no usable id).
 */
export function recordRecentlyViewedListing(item, storage) {
  const snapshot = sanitizeListingSnapshot(item);
  const current = loadRecentlyViewedListings(storage);
  if (!snapshot) return current;
  const items = [
    snapshot,
    ...current.filter(entry => entry.id !== snapshot.id)
  ].slice(0, RECENTLY_VIEWED_LISTINGS_CAP);
  return saveSnapshots(RECENTLY_VIEWED_LISTINGS_STORAGE_KEY, items, storage);
}

export function clearRecentlyViewedListings(storage) {
  return clearSnapshots(RECENTLY_VIEWED_LISTINGS_STORAGE_KEY, storage);
}

/* ------------------------------------------------------------------ */
/* Compare tray                                                        */
/* ------------------------------------------------------------------ */

export function loadCompareListings(storage) {
  return loadSnapshots(COMPARE_LISTINGS_STORAGE_KEY, COMPARE_LISTINGS_CAP, storage);
}

export function isInCompareListings(itemOrId, storage) {
  const id = idOf(itemOrId);
  if (!id) return false;
  return loadCompareListings(storage).some(item => item.id === id);
}

/**
 * Toggles a listing in the compare tray (cap 3). Adding a fourth distinct
 * listing changes nothing and reports full: true so the UI can explain.
 * Returns { items, added, removed, full }.
 */
export function toggleCompareListing(item, storage) {
  const snapshot = sanitizeListingSnapshot(item);
  const current = loadCompareListings(storage);
  if (!snapshot) return { items: current, added: false, removed: false, full: false };
  if (current.some(entry => entry.id === snapshot.id)) {
    const items = current.filter(entry => entry.id !== snapshot.id);
    saveSnapshots(COMPARE_LISTINGS_STORAGE_KEY, items, storage);
    return { items, added: false, removed: true, full: false };
  }
  if (current.length >= COMPARE_LISTINGS_CAP) {
    return { items: current, added: false, removed: false, full: true };
  }
  const items = [...current, snapshot];
  saveSnapshots(COMPARE_LISTINGS_STORAGE_KEY, items, storage);
  return { items, added: true, removed: false, full: items.length >= COMPARE_LISTINGS_CAP };
}

export function clearCompareListings(storage) {
  return clearSnapshots(COMPARE_LISTINGS_STORAGE_KEY, storage);
}

/**
 * Same-part grouping key: normalized subcategory (falling back to
 * category) + canonical make + canonical model, so "دينامو / Hyundai /
 * Elantra" and "دينامو / هيونداي / النترا" land in one group. Returns ''
 * when the item names no part at all — such items never group together.
 */
export function compareGroupKey(item) {
  if (!item || typeof item !== 'object') return '';
  const part = normalizeVehicleSearchText(item.subcategory || item.part || item.category || '');
  if (!part) return '';
  const makeEntry = resolveCanonicalMake(item.make);
  const make = makeEntry ? makeEntry.slug : normalizeVehicleSearchText(item.make || '');
  const modelRes = resolveCanonicalModel(makeEntry ? makeEntry.slug : item.make, item.model);
  const model = modelRes
    ? (modelRes.isLegacyFamily ? modelRes.family.legacySlugs[0] : modelRes.model.slug)
    : normalizeVehicleSearchText(item.model || '');
  return `${part}|${make}|${model}`;
}

export function canCompareTogether(a, b) {
  const keyA = compareGroupKey(a);
  return Boolean(keyA) && keyA === compareGroupKey(b);
}

/**
 * Groups items that are the same part for the same vehicle — the sets a
 * buyer can meaningfully compare side by side. Only groups of 2+ are
 * returned, largest first, each as { key, items } in input order.
 */
export function groupCompareCandidates(items) {
  const groups = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const key = compareGroupKey(item);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.entries()]
    .filter(([, groupItems]) => groupItems.length >= 2)
    .map(([key, groupItems]) => ({ key, items: groupItems }))
    .sort((a, b) => b.items.length - a.items.length);
}

/* ------------------------------------------------------------------ */
/* Share links                                                         */
/* ------------------------------------------------------------------ */

/**
 * Canonical product-page URL for sharing. Origin may be omitted, in which
 * case a same-origin relative path is returned.
 */
export function buildListingShareUrl(origin, id) {
  const listingId = idOf(id);
  const base = String(origin || '').trim().replace(/\/+$/, '');
  const path = `/product_info_page?id=${encodeURIComponent(listingId)}`;
  return base ? `${base}${path}` : path;
}

function formatSharePrice(price, lang) {
  const value = cleanPrice(price);
  if (value === null) return lang === 'en' ? 'Price on request' : 'السعر عند التواصل';
  const formatted = value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return lang === 'en' ? `${formatted} EGP` : `${formatted} جنيه`;
}

/** Plain-text share message: title, vehicle, price (or on-request), URL. */
export function buildListingShareText({ origin, item, lang = 'ar' } = {}) {
  const snapshot = sanitizeListingSnapshot(item) || {};
  const title = snapshot.title || (lang === 'en' ? 'Auto part' : 'قطعة غيار');
  const lines = [
    [title, snapshot.vehicleLabel].filter(Boolean).join(' — '),
    formatSharePrice(snapshot.price, lang),
    buildListingShareUrl(origin, snapshot.id || item?.id)
  ];
  return lines.filter(Boolean).join('\n');
}

/** WhatsApp share href (wa.me) with the encoded share text. */
export function buildWhatsAppShareHref({ origin, item, lang = 'ar' } = {}) {
  const text = buildListingShareText({ origin, item, lang });
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
