// Pure helpers + sequential queue for seller bulk photo listing.
// One photo = one AI call (existing /api/seller/analyze-photo, shared
// 30/hour seller scan quota) = one DRAFT listing. Nothing here ever
// publishes: drafts are created with status 'draft' + isAvailable false
// and only move on when the seller explicitly publishes from review.

import { planPhotoPrefill } from './photo-prefill.js';
import { isValidCategory, isValidSubcategory } from '../../product-categories.js';
import { parseOptionalPrice } from './optional-price.js';

export const MAX_BULK_PHOTOS = 20;
export const BULK_QUOTA_MESSAGE = 'وصلت لحد تحليل الصور بالذكاء الاصطناعي (30 صورة في الساعة). كمّلنا باقي الصور كمسودات يدوية تملّي بياناتها بنفسك، أو حاول تاني بعد ساعة.';

export function capBulkPhotos(files = []) {
  const list = Array.isArray(files) ? files : [];
  return {
    accepted: list.slice(0, MAX_BULK_PHOTOS),
    dropped: Math.max(0, list.length - MAX_BULK_PHOTOS)
  };
}

// Build the draft listing payload from an AI suggestion (or null for a
// manual draft). Only confidence-gated fields are prefilled (same rules
// as single-photo prefill); unknown make/model/category stay empty for
// the seller to fill in review — never invented.
export function draftFromSuggestion(suggestion, { photoUrl = '', seller = {} } = {}) {
  const { apply } = suggestion ? planPhotoPrefill({}, suggestion) : { apply: {} };
  return {
    partName: apply.partName || apply.subcategory || '',
    category: apply.category || '',
    subcategory: apply.subcategory || '',
    position: apply.position || null,
    conditionGrade: apply.conditionGrade || null,
    partType: apply.partType || 'used',
    make: apply.make || '',
    model: apply.model || '',
    year: '',
    price: null,
    quantity: 1,
    photoUrls: photoUrl ? [photoUrl] : [],
    sellerName: seller.sellerName || '',
    sellerContact: seller.sellerContact || '',
    sellerLocation: seller.sellerLocation || '',
    status: 'draft',
    isAvailable: false
  };
}

// A draft may only be published once the seller has reviewed it into a
// complete listing. Price is OPTIONAL (AI never suggests one): empty
// publishes as NULL («السعر عند التواصل») after a reminder confirm in
// the UI; an explicitly entered 0/negative price is an error.
export function validateDraftForPublish(draft = {}) {
  const errors = [];
  const price = parseOptionalPrice(draft.price);
  if (!String(draft.partName || '').trim()) errors.push('اكتب اسم القطعة قبل النشر.');
  if (!price.ok) errors.push(price.error);
  const category = String(draft.category || '').trim();
  const subcategory = String(draft.subcategory || '').trim();
  if (!category || !isValidCategory(category)) errors.push('اختار التصنيف الرئيسي قبل النشر.');
  else if (!subcategory || !isValidSubcategory(category, subcategory)) errors.push('اختار نوع القطعة قبل النشر.');
  if (!String(draft.make || '').trim()) errors.push('اختار ماركة العربية قبل النشر.');
  if (!String(draft.model || '').trim()) errors.push('اختار موديل العربية قبل النشر.');
  return { ok: errors.length === 0, errors };
}

// Where a published draft lands, mirroring single-listing creation:
// verified sellers go live, everyone else waits for admin review.
// (The DB trigger enforces the same rule server-side.)
export function publishStatusForSeller(isVerified) {
  return isVerified ? 'approved' : 'pending';
}

function isQuotaError(err) {
  return Number(err?.status || err?.statusCode) === 429;
}

// Sequential, cancel-safe queue. Injected steps keep this testable:
//   prepare(item)          -> photoUrl (upload; may throw)
//   analyze(item)          -> suggestion (one AI call; may throw 429)
//   createDraft(item, suggestionOrNull, photoUrl) -> draft id/record
// On quota (429) AI stops for the rest of the batch and remaining photos
// still become manual drafts. Other AI failures degrade that one photo
// to a manual draft. Cancel is honoured between photos: photos not yet
// started are left untouched, drafts already created stay as drafts.
export async function runBulkPhotoQueue(items = [], {
  prepare,
  analyze,
  createDraft,
  isCancelled = () => false,
  onProgress = () => {}
} = {}) {
  const list = Array.isArray(items) ? items.slice(0, MAX_BULK_PHOTOS) : [];
  const summary = {
    total: list.length,
    created: [],
    failed: [],
    manualCount: 0,
    quotaHit: false,
    quotaMessage: '',
    cancelled: false,
    remaining: 0
  };
  for (let index = 0; index < list.length; index += 1) {
    if (isCancelled()) {
      summary.cancelled = true;
      summary.remaining = list.length - index;
      break;
    }
    const item = list[index];
    onProgress({ index, total: list.length, phase: 'working', item });
    try {
      const photoUrl = prepare ? await prepare(item, index) : '';
      let suggestion = null;
      if (!summary.quotaHit && analyze) {
        try {
          suggestion = await analyze(item, index);
        } catch (err) {
          if (isQuotaError(err)) {
            summary.quotaHit = true;
            summary.quotaMessage = BULK_QUOTA_MESSAGE;
          }
          suggestion = null; // manual draft for this photo either way
        }
      }
      const draft = await createDraft(item, suggestion, photoUrl, index);
      if (!suggestion) summary.manualCount += 1;
      summary.created.push(draft);
      onProgress({ index, total: list.length, phase: 'created', item, draft, manual: !suggestion });
    } catch (err) {
      summary.failed.push({ index, item, error: err?.message || 'تعذر إنشاء المسودة.' });
      onProgress({ index, total: list.length, phase: 'failed', item, error: err });
    }
  }
  onProgress({ index: list.length, total: list.length, phase: 'done', summary });
  return summary;
}
