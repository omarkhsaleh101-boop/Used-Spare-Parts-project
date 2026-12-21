/**
 * Admin moderation queue — pure hint logic + decision/transition planning.
 * Shared by server.js (authoritative) and admin-dashboard.js (labels only).
 * Hints are advisory: nothing here ever auto-approves/rejects anything.
 */

import { assessListingYears } from '../../lib/year-guard.js';

export const MODERATION_MAX_BULK = 100;
export const MODERATION_REASON_MIN = 4;
export const MODERATION_REASON_MAX = 500;
export const PRICE_OUTLIER_MIN_SAMPLES = 5;
export const PRICE_OUTLIER_RATIO = 3;
export const NEW_SELLER_DAYS = 7;
export const NEW_SELLER_MANY_LISTINGS = 10;

const ARABIC_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };

/** Forgiving Arabic/Latin title normalization for duplicate detection. */
export function normalizeListingTitle(value) {
  return String(value ?? '')
    .replace(/[٠-٩۰-۹]/g, ch => ARABIC_DIGITS[ch] || ch)
    .replace(/[ً-ٰٟ]/g, '') // diacritics
    .replace(/ـ/g, '') // tatweel
    .replace(/[إأآا]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Egyptian phone -> national digits (01xxxxxxxxx); '' when unusable. */
export function normalizeEgyptianPhone(value) {
  let digits = String(value ?? '')
    .replace(/[٠-٩۰-۹]/g, ch => ARABIC_DIGITS[ch] || ch)
    .replace(/\D/g, '');
  if (digits.startsWith('0020')) digits = digits.slice(4);
  else if (digits.startsWith('20') && digits.length === 12) digits = digits.slice(2);
  if (digits.length === 10 && digits.startsWith('1')) digits = `0${digits}`;
  return /^01[0125]\d{8}$/.test(digits) ? digits : '';
}

export function median(values) {
  const nums = (values || []).map(Number).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (!nums.length) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

function listingPhotos(listing) {
  const raw = listing?.photo_urls ?? listing?.photoUrls ?? [];
  return (Array.isArray(raw) ? raw : []).map(u => String(u || '').trim()).filter(Boolean);
}

function categoryKey(listing) {
  const cat = normalizeListingTitle(listing?.category || '');
  const sub = normalizeListingTitle(listing?.subcategory || '');
  return sub ? `${cat}|${sub}` : cat;
}

const HINT_LABELS = Object.freeze({
  duplicate_title: { ar: 'عنوان مكرر عند نفس التاجر', en: 'Duplicate title from same seller' },
  duplicate_photo: { ar: 'نفس الصورة مستخدمة في إعلان تاني', en: 'Same photo used on another listing' },
  shared_phone: { ar: 'رقم الموبايل مستخدم عند تاجر تاني', en: 'Phone shared with another seller' },
  no_photo: { ar: 'مفيش صور', en: 'No photos' },
  price_outlier: { ar: 'السعر بعيد عن متوسط الفئة', en: 'Price far from category median' },
  new_seller_many_listings: { ar: 'حساب جديد وإعلانات كتير', en: 'New account with many listings' },
  year_mismatch: { ar: 'سنة الصنع مش مناسبة لجيل الموديل', en: 'Year outside model generation' }
});

export function moderationHintLabel(type) {
  return HINT_LABELS[type] || { ar: type, en: type };
}

/**
 * Compute advisory hints. listings/sellers are raw rows (snake_case) or
 * camelCase seller objects; both shapes are tolerated.
 * Returns { listingHints: Map<id, hint[]>, sellerHints: Map<id, hint[]> }
 * hint = { type, ar, en, count?, relatedIds? }
 */
export function computeModerationHints({ listings = [], sellers = [], now = Date.now() } = {}) {
  const listingHints = new Map();
  const sellerHints = new Map();
  const add = (map, id, hint) => {
    if (!id) return;
    if (!map.has(id)) map.set(id, []);
    if (!map.get(id).some(h => h.type === hint.type)) map.get(id).push(hint);
  };
  const hint = (type, extra = {}) => ({ type, ...HINT_LABELS[type], ...extra });

  const live = (listings || []).filter(l => l && l.id && String(l.status || 'pending').toLowerCase() !== 'rejected');

  // Duplicate title within same seller
  const bySellerTitle = new Map();
  for (const l of live) {
    const title = normalizeListingTitle(l.part_name ?? l.partName ?? l.title ?? '');
    if (!title || !l.seller_id) continue;
    const key = `${l.seller_id}|${title}`;
    if (!bySellerTitle.has(key)) bySellerTitle.set(key, []);
    bySellerTitle.get(key).push(l.id);
  }
  for (const ids of bySellerTitle.values()) {
    if (ids.length < 2) continue;
    for (const id of ids) add(listingHints, id, hint('duplicate_title', { count: ids.length, relatedIds: ids.filter(x => x !== id).slice(0, 10) }));
  }

  // Same photo URL anywhere
  const byPhoto = new Map();
  for (const l of live) {
    for (const url of listingPhotos(l)) {
      if (!byPhoto.has(url)) byPhoto.set(url, new Set());
      byPhoto.get(url).add(l.id);
    }
  }
  for (const ids of byPhoto.values()) {
    if (ids.size < 2) continue;
    for (const id of ids) add(listingHints, id, hint('duplicate_photo', { count: ids.size, relatedIds: [...ids].filter(x => x !== id).slice(0, 10) }));
  }

  // Shared phone across sellers
  const byPhone = new Map();
  for (const s of sellers || []) {
    const phone = normalizeEgyptianPhone(s?.phone);
    if (!phone || !s.id) continue;
    if (!byPhone.has(phone)) byPhone.set(phone, []);
    byPhone.get(phone).push(s.id);
  }
  const sharedPhoneSellerIds = new Set();
  for (const ids of byPhone.values()) {
    if (ids.length < 2) continue;
    for (const id of ids) {
      sharedPhoneSellerIds.add(id);
      add(sellerHints, id, hint('shared_phone', { count: ids.length, relatedIds: ids.filter(x => x !== id).slice(0, 10) }));
    }
  }

  // Price outlier vs category median (needs enough real samples)
  const pricesByCategory = new Map();
  for (const l of live) {
    const key = categoryKey(l);
    const price = Number(l.price);
    if (!key || !Number.isFinite(price) || price <= 0) continue;
    if (!pricesByCategory.has(key)) pricesByCategory.set(key, []);
    pricesByCategory.get(key).push(price);
  }
  const medianByCategory = new Map();
  for (const [key, prices] of pricesByCategory) {
    if (prices.length >= PRICE_OUTLIER_MIN_SAMPLES) medianByCategory.set(key, median(prices));
  }

  // New seller with many listings
  const listingCountBySeller = new Map();
  for (const l of live) if (l.seller_id) listingCountBySeller.set(l.seller_id, (listingCountBySeller.get(l.seller_id) || 0) + 1);
  const newBusySellerIds = new Set();
  for (const s of sellers || []) {
    const created = Date.parse(s?.created_at ?? s?.createdAt ?? '');
    const count = listingCountBySeller.get(s?.id) || 0;
    if (Number.isFinite(created) && now - created < NEW_SELLER_DAYS * 86400000 && count >= NEW_SELLER_MANY_LISTINGS) {
      newBusySellerIds.add(s.id);
      add(sellerHints, s.id, hint('new_seller_many_listings', { count }));
    }
  }

  for (const l of live) {
    if (!listingPhotos(l).length) add(listingHints, l.id, hint('no_photo'));
    const med = medianByCategory.get(categoryKey(l));
    const price = Number(l.price);
    if (med && Number.isFinite(price) && price > 0 && (price >= med * PRICE_OUTLIER_RATIO || price <= med / PRICE_OUTLIER_RATIO)) {
      add(listingHints, l.id, hint('price_outlier', { price, categoryMedian: Math.round(med) }));
    }
    const yearCheck = assessListingYears({ make: l.make, model: l.model, year: l.year });
    if (!yearCheck.ok && yearCheck.years.length) add(listingHints, l.id, hint('year_mismatch'));
    if (sharedPhoneSellerIds.has(l.seller_id)) add(listingHints, l.id, hint('shared_phone'));
    if (newBusySellerIds.has(l.seller_id)) add(listingHints, l.id, hint('new_seller_many_listings', { count: listingCountBySeller.get(l.seller_id) }));
  }

  return { listingHints, sellerHints };
}

/** Validate an approve/reject decision. Reject always needs a reason. */
export function validateModerationDecision(body = {}) {
  const decision = String(body.decision || '').trim().toLowerCase();
  if (decision !== 'approved' && decision !== 'rejected') {
    return { ok: false, error: 'Decision must be "approved" or "rejected".' };
  }
  const reason = String(body.reason ?? '').replace(/\r\n/g, '\n').trim().slice(0, MODERATION_REASON_MAX);
  if (decision === 'rejected' && reason.length < MODERATION_REASON_MIN) {
    return { ok: false, error: `A rejection reason of at least ${MODERATION_REASON_MIN} characters is required.` };
  }
  const rawIds = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : []);
  const ids = [...new Set(rawIds.map(id => String(id || '').trim()).filter(Boolean))];
  if (!ids.length) return { ok: false, error: 'At least one id is required.' };
  if (ids.length > MODERATION_MAX_BULK) return { ok: false, error: `At most ${MODERATION_MAX_BULK} items per request.` };
  return { ok: true, decision, reason, ids };
}

/**
 * Plan a listing status transition. Approve: pending/rejected -> approved.
 * Reject: pending/approved -> rejected (takedown of a recent listing).
 * Same-state is a no-op error so bulk results stay honest.
 */
export function planListingTransition(currentStatus, decision, reason = '') {
  const current = String(currentStatus || 'pending').trim().toLowerCase();
  if (!['pending', 'approved', 'rejected'].includes(current)) {
    return { ok: false, error: `Unknown listing status "${current}".` };
  }
  if (current === decision) return { ok: false, error: `Listing is already ${decision}.`, already: true };
  if (decision === 'approved') {
    return { ok: true, nextStatus: 'approved', patch: { status: 'approved', rejection_reason: null } };
  }
  return { ok: true, nextStatus: 'rejected', patch: { status: 'rejected', rejection_reason: reason, is_available: false } };
}

/**
 * Plan a pending-seller transition using existing flags only (no schema
 * change): approve verifies (+clears suspension); reject keeps the seller
 * unverified and suspends the profile so they leave the queue — reversible
 * from the Sellers tab. Reason is recorded in the audit log by the caller.
 */
export function planSellerTransition(seller = {}, decision) {
  const isVerified = Boolean(seller.is_verified ?? seller.isVerified);
  const isSuspended = Boolean(seller.is_suspended ?? seller.isSuspended);
  if (decision === 'approved') {
    if (isVerified && !isSuspended) return { ok: false, error: 'Seller is already approved.', already: true };
    return { ok: true, patch: { is_verified: true, is_suspended: false } };
  }
  if (!isVerified && isSuspended) return { ok: false, error: 'Seller is already rejected.', already: true };
  return { ok: true, patch: { is_verified: false, is_suspended: true } };
}

/** Pending seller = not verified and not suspended/rejected. */
export function isPendingSeller(seller = {}) {
  return !Boolean(seller.is_verified ?? seller.isVerified) && !Boolean(seller.is_suspended ?? seller.isSuspended);
}
