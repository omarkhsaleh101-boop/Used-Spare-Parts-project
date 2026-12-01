/**
 * Shared pure domain helpers for order ratings & moderated reviews.
 *
 * Rules:
 * - Eligible orders: status === 'delivered' or 'completed'
 * - Buyer -> Seller: 1..5 star rating (counted immediately in seller's automatic score)
 *   + optional text review (starts as 'pending' until Super Admin approves/rejects).
 * - Seller -> Buyer: 1..5 star rating ONLY (text reviews are strictly disallowed).
 */

export const REVIEW_DIRECTIONS = Object.freeze({
  BUYER_TO_SELLER: 'buyer_to_seller',
  SELLER_TO_BUYER: 'seller_to_buyer'
});

export const REVIEW_STATUSES = Object.freeze({
  NONE: 'none',
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected'
});

export const MAX_REVIEW_TEXT_LENGTH = 1000;
export const MAX_MODERATION_NOTE_LENGTH = 500;

export function isOrderEligibleForRating(status) {
  const normalized = String(status || '').trim().toLowerCase();
  return normalized === 'delivered' || normalized === 'completed';
}

export function validateRatingScore(value) {
  const num = Number(value);
  if (!Number.isInteger(num) || num < 1 || num > 5) {
    return null;
  }
  return num;
}

export function sanitizeReviewText(value, maxLength = MAX_REVIEW_TEXT_LENGTH) {
  const raw = String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  if (!raw) return '';
  return raw.slice(0, maxLength);
}

export function normalizeReviewRecord(row = {}) {
  if (!row || typeof row !== 'object') return null;
  const direction = row.direction === REVIEW_DIRECTIONS.SELLER_TO_BUYER
    ? REVIEW_DIRECTIONS.SELLER_TO_BUYER
    : REVIEW_DIRECTIONS.BUYER_TO_SELLER;
  const rating = validateRatingScore(row.rating);
  if (!rating) return null;

  const isSellerToBuyer = direction === REVIEW_DIRECTIONS.SELLER_TO_BUYER;
  const reviewText = isSellerToBuyer
    ? ''
    : sanitizeReviewText(row.review_text ?? row.reviewText ?? '');

  const rawStatus = String(row.review_status ?? row.reviewStatus ?? '').trim().toLowerCase();
  let reviewStatus = REVIEW_STATUSES.NONE;
  if (!isSellerToBuyer && reviewText) {
    if (
      rawStatus === REVIEW_STATUSES.APPROVED ||
      rawStatus === REVIEW_STATUSES.REJECTED ||
      rawStatus === REVIEW_STATUSES.PENDING
    ) {
      reviewStatus = rawStatus;
    } else {
      reviewStatus = REVIEW_STATUSES.PENDING;
    }
  }

  return {
    id: String(row.id || `${row.order_id || row.orderId || ''}:${direction}`),
    orderId: String(row.order_id ?? row.orderId ?? '').trim(),
    direction,
    reviewerId: String(row.reviewer_id ?? row.reviewerId ?? '').trim(),
    revieweeId: String(row.reviewee_id ?? row.revieweeId ?? '').trim(),
    rating,
    reviewText,
    reviewStatus,
    reviewerName: String(row.reviewer_name ?? row.reviewerName ?? '').trim().slice(0, 120),
    revieweeName: String(row.reviewee_name ?? row.revieweeName ?? '').trim().slice(0, 160),
    partName: String(row.part_name ?? row.partName ?? '').trim().slice(0, 200),
    orderNumber: String(row.order_number ?? row.orderNumber ?? '').trim().slice(0, 40),
    moderatedBy: row.moderated_by ?? row.moderatedBy ?? null,
    moderatedAt: row.moderated_at ?? row.moderatedAt ?? null,
    moderationNote: sanitizeReviewText(row.moderation_note ?? row.moderationNote ?? '', MAX_MODERATION_NOTE_LENGTH),
    createdAt: row.created_at ?? row.createdAt ?? null,
    updatedAt: row.updated_at ?? row.updatedAt ?? null
  };
}

/**
 * Computes automatic rating score summary across all submitted ratings.
 * Ratings are counted immediately regardless of whether an optional text review
 * is pending or rejected by moderation.
 */
export function computeRatingSummary(records = []) {
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  let count = 0;

  for (const raw of Array.isArray(records) ? records : []) {
    const rating = validateRatingScore(raw?.rating);
    if (!rating) continue;
    distribution[rating] += 1;
    sum += rating;
    count += 1;
  }

  const average = count > 0 ? Math.round((sum / count) * 10) / 10 : 0;
  return {
    average,
    count,
    distribution
  };
}

/**
 * Returns ONLY super-admin-approved public text reviews for a seller profile.
 * Never exposes pending, rejected, empty, or seller-to-buyer entries.
 */
export function filterPublicPublishedReviews(records = []) {
  const published = [];
  for (const raw of Array.isArray(records) ? records : []) {
    const rec = normalizeReviewRecord(raw);
    if (!rec) continue;
    if (rec.direction !== REVIEW_DIRECTIONS.BUYER_TO_SELLER) continue;
    if (!rec.reviewText) continue;
    if (rec.reviewStatus !== REVIEW_STATUSES.APPROVED) continue;
    published.push({
      orderId: rec.orderId,
      rating: rec.rating,
      reviewText: rec.reviewText,
      buyerName: rec.reviewerName || 'عميل موثق',
      reviewerName: rec.reviewerName || 'عميل موثق',
      partName: rec.partName,
      createdAt: rec.createdAt,
      approvedAt: rec.moderatedAt || rec.updatedAt || rec.createdAt
    });
  }
  published.sort((a, b) => String(b.approvedAt || b.createdAt || '').localeCompare(String(a.approvedAt || a.createdAt || '')));
  return published;
}
