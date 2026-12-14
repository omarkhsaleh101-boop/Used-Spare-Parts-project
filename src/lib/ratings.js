/**
 * Shared validation, moderation, and aggregation helpers for the
 * Souq Al-Asli rating score & review moderation system.
 *
 * Business rules enforced consistently on client and server:
 * 1. Ratings are only allowed after a sale is completed (`delivered` / `completed`).
 * 2. Customer -> Seller: 1..5 star rating is AUTOMATIC (immediately counted in
 *    seller score). Optional written review starts as `pending` and requires
 *    Super Admin approval (`approved`) before appearing publicly on the seller profile.
 * 3. Seller -> Customer: 1..5 star rating ONLY. Sellers cannot leave written reviews.
 */

export const MAX_REVIEW_TEXT_LENGTH = 1000;
export const MAX_MODERATION_NOTE_LENGTH = 400;

export const VALID_REVIEW_STATUSES = Object.freeze([
  'none',
  'pending',
  'approved',
  'rejected'
]);

export const COMPLETED_ORDER_STATUSES = Object.freeze([
  'delivered',
  'completed'
]);

export const PAID_ORDER_STATUSES = Object.freeze([
  'paid'
]);

export function isOrderEligibleForRating(orderOrStatus) {
  if (!orderOrStatus) return false;
  const status = (typeof orderOrStatus === 'string'
    ? orderOrStatus
    : String(orderOrStatus?.status || '')).trim().toLowerCase();
  if (COMPLETED_ORDER_STATUSES.includes(status) || PAID_ORDER_STATUSES.includes(status)) {
    return true;
  }
  if (typeof orderOrStatus === 'object' && status !== 'cancelled' && status !== 'declined') {
    if (Boolean(orderOrStatus?.manualCheckout?.paidAt) || Boolean(orderOrStatus?.isPaid)) {
      return true;
    }
    const paymentStatus = String(orderOrStatus?.paymentStatus || '').trim().toLowerCase();
    if (paymentStatus === 'paid') return true;
  }
  return false;
}

export function validateRatingScore(rawScore) {
  if (rawScore === null || rawScore === undefined || rawScore === '') {
    return { valid: false, value: null, error: 'يرجى اختيار تقييم من 1 إلى 5 نجوم.' };
  }
  const num = Number(rawScore);
  if (!Number.isInteger(num) || num < 1 || num > 5) {
    return { valid: false, value: null, error: 'التقييم يجب أن يكون رقماً صحيحاً بين 1 و 5.' };
  }
  return { valid: true, value: num, error: null };
}

export function validateCustomerReviewText(rawText) {
  if (rawText === null || rawText === undefined) {
    return { valid: true, value: '', hasReview: false, error: null };
  }
  if (typeof rawText !== 'string') {
    return { valid: false, value: '', hasReview: false, error: 'نص المراجعة غير صالح.' };
  }
  const trimmed = rawText.replace(/\r\n/g, '\n').trim();
  if (trimmed.length === 0) {
    return { valid: true, value: '', hasReview: false, error: null };
  }
  if (trimmed.length > MAX_REVIEW_TEXT_LENGTH) {
    return {
      valid: false,
      value: '',
      hasReview: false,
      error: `الحد الأقصى لطول المراجعة هو ${MAX_REVIEW_TEXT_LENGTH} حرف.`
    };
  }
  return { valid: true, value: trimmed, hasReview: true, error: null };
}

export function validateSellerToBuyerRatingPayload(payload = {}) {
  const scoreCheck = validateRatingScore(payload?.rating);
  if (!scoreCheck.valid) {
    return { valid: false, rating: null, error: scoreCheck.error };
  }
  // Explicitly disallow any written review from a seller for a customer
  const forbiddenReviewText = String(
    payload?.reviewText ?? payload?.review_text ?? payload?.review ?? payload?.comment ?? ''
  ).trim();
  if (forbiddenReviewText.length > 0) {
    return {
      valid: false,
      rating: null,
      error: 'يمكن للتاجر تقييم المشتري بالنجوم فقط ولا يمكن كتابة مراجعة نصية.'
    };
  }
  return { valid: true, rating: scoreCheck.value, error: null };
}

export function computeRatingSummary(entries = []) {
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  let count = 0;

  if (Array.isArray(entries)) {
    for (const entry of entries) {
      const score = Number(entry?.rating ?? entry?.score);
      if (Number.isInteger(score) && score >= 1 && score <= 5) {
        distribution[score] += 1;
        sum += score;
        count += 1;
      }
    }
  }

  return {
    average: count > 0 ? Math.round((sum / count) * 10) / 10 : 0,
    count,
    distribution
  };
}

export function filterPublicSellerReviews(entries = []) {
  if (!Array.isArray(entries)) return [];
  return entries
    .filter(entry => {
      const status = String(entry?.reviewStatus ?? entry?.review_status ?? 'none').toLowerCase();
      const text = String(entry?.reviewText ?? entry?.review_text ?? '').trim();
      return status === 'approved' && text.length > 0;
    })
    .map(entry => ({
      id: String(entry.id || ''),
      orderId: String(entry.orderId ?? entry.order_id ?? ''),
      sellerId: String(entry.sellerId ?? entry.seller_id ?? ''),
      buyerName: String(entry.buyerName ?? entry.buyer_name ?? 'مشتري موثق').trim() || 'مشتري موثق',
      partName: String(entry.partName ?? entry.part_name ?? '').trim(),
      rating: Number(entry.rating || 0),
      reviewText: String(entry.reviewText ?? entry.review_text ?? '').trim(),
      createdAt: entry.createdAt ?? entry.created_at ?? null,
      moderatedAt: entry.moderatedAt ?? entry.moderated_at ?? null
    }))
    .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
}

export function getRatingLabel(score, lang = 'ar') {
  const isEn = String(lang || 'ar').toLowerCase().startsWith('en');
  const n = Number(score);
  if (isEn) {
    return {
      1: 'Poor',
      2: 'Fair',
      3: 'Good',
      4: 'Very Good',
      5: 'Excellent'
    }[n] || '';
  }
  return {
    1: 'سيئ',
    2: 'مقبول',
    3: 'جيد',
    4: 'جيد جداً',
    5: 'ممتاز'
  }[n] || '';
}

export function renderStarsHtml(rating, { sizeClass = 'text-[16px]', activeClass = 'text-amber-500', inactiveClass = 'text-slate-300' } = {}) {
  const value = Math.max(0, Math.min(5, Number(rating) || 0));
  const full = Math.floor(value);
  const hasHalf = value - full >= 0.4 && value - full < 0.9;
  const roundedFull = value - full >= 0.9 ? full + 1 : full;
  let html = '<span class="inline-flex items-center gap-0.5" dir="ltr" aria-hidden="true">';
  for (let i = 1; i <= 5; i += 1) {
    if (i <= roundedFull) {
      html += `<span class="material-symbols-outlined ${sizeClass} ${activeClass}" style="font-variation-settings:'FILL' 1;">star</span>`;
    } else if (i === roundedFull + 1 && hasHalf) {
      html += `<span class="material-symbols-outlined ${sizeClass} ${activeClass}" style="font-variation-settings:'FILL' 1;">star_half</span>`;
    } else {
      html += `<span class="material-symbols-outlined ${sizeClass} ${inactiveClass}" style="font-variation-settings:'FILL' 0;">star</span>`;
    }
  }
  html += '</span>';
  return html;
}
