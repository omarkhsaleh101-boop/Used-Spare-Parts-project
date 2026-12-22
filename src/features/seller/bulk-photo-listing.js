// Pure helpers + sequential queue for seller bulk photo listing.
// One photo = one AI call (/api/seller/analyze-photo with source:'bulk',
// its own 120 photos/hour per-seller bucket, separate from the 30/hour
// handwritten-sheet scan bucket) = one DRAFT listing. Nothing here ever
// publishes: drafts are created with status 'draft' + isAvailable false
// and only move on when the seller explicitly publishes from review.
//
// This page absorbed the old quick-capture flow: batch vehicle defaults,
// editable year/CC/position/condition on each draft, stricter publish
// validation, low-confidence confirmation, per-draft AI retry, and the
// seller warranty/delivery/return/track-inventory defaults on publish.

import { planPhotoPrefill } from './photo-prefill.js';
import {
  POSITION_TYPES,
  getPartPositionType,
  isListingEngineCCSensitive,
  isValidCategory,
  isValidSubcategory,
  normalizePositionValue
} from '../../shared/lib/product-categories.js';
import { parseOptionalPrice } from '../listings/optional-price.js';
import { resolveCanonicalVehicle } from '../listings/vehicle-catalog.js';
import { parseYearField } from '../../shared/ui/year-field.js';
import { listingYearError } from '../../lib/year-guard.js';
import { normalizeEngineCC } from '../../data/engineDisplacements.js';
import { validatePartCondition } from '../listings/part-condition.js';
import {
  DEFAULT_INSURED_DELIVERY_TERMS,
  formatWarrantyLabel,
  resolveSellerWarrantyDaysForCategory
} from '../listings/warranty-policy.js';

export const MAX_BULK_PHOTOS = 20;
export const BULK_PHOTO_HOURLY_LIMIT = 120;
export const BULK_QUOTA_MESSAGE = 'وصلت لحد تحليل الصور بالذكاء الاصطناعي (120 صورة في الساعة). كمّلنا باقي الصور كمسودات يدوية تملّي بياناتها بنفسك، أو حاول تاني بعد ساعة.';

export function capBulkPhotos(files = [], alreadyQueued = 0) {
  const list = Array.isArray(files) ? files : [];
  const room = Math.max(0, MAX_BULK_PHOTOS - Math.max(0, Number(alreadyQueued) || 0));
  return {
    accepted: list.slice(0, room),
    dropped: Math.max(0, list.length - room)
  };
}

const cleanText = (value) => String(value ?? '').trim();

// Batch vehicle defaults (make/model/year/engine CC) fill only what a
// draft is lacking — seller/AI values already on the draft always win.
// Make+model move as a pair: a default model is never bolted onto a
// different make the draft already carries. Returns a new object plus
// whether anything changed; the input draft is not mutated.
export function applyBatchVehicleDefaults(draft = {}, defaults = {}) {
  const next = { ...draft };
  let changed = false;
  const make = cleanText(defaults.make);
  const model = cleanText(defaults.model);
  if (make && model && !cleanText(next.make) && !cleanText(next.model)) {
    next.make = make;
    next.model = model;
    changed = true;
  }
  const year = cleanText(defaults.year);
  if (year && !cleanText(next.year)) {
    next.year = year;
    changed = true;
  }
  const engineCC = normalizeEngineCC(defaults.engineCC);
  if (engineCC && engineCC !== 'all' && !normalizeEngineCC(next.engineCC)) {
    next.engineCC = engineCC;
    changed = true;
  }
  return { draft: next, changed };
}

// Build the draft listing payload from an AI suggestion (or null for a
// manual draft). Only confidence-gated fields are prefilled (same rules
// as single-photo prefill); unknown make/model/category stay empty for
// the seller to fill in review — never invented. Batch vehicle defaults
// fill whatever the suggestion left empty.
export function draftFromSuggestion(suggestion, { photoUrl = '', seller = {}, vehicleDefaults = null } = {}) {
  const { apply } = suggestion ? planPhotoPrefill({}, suggestion) : { apply: {} };
  const base = {
    partName: apply.partName || apply.subcategory || '',
    category: apply.category || '',
    subcategory: apply.subcategory || '',
    position: apply.position || null,
    conditionGrade: apply.conditionGrade || null,
    partType: apply.partType || 'used',
    manufacturerCountry: apply.manufacturerCountry || '',
    make: apply.make || '',
    model: apply.model || '',
    year: '',
    engineCC: null,
    price: null,
    quantity: 1,
    photoUrls: photoUrl ? [photoUrl] : [],
    sellerName: seller.sellerName || '',
    sellerContact: seller.sellerContact || '',
    sellerLocation: seller.sellerLocation || '',
    status: 'draft',
    isAvailable: false
  };
  return vehicleDefaults ? applyBatchVehicleDefaults(base, vehicleDefaults).draft : base;
}

// Merge a fresh AI suggestion into an existing draft for per-draft retry.
// Seller-entered (non-empty) fields are never overwritten — same
// confidence gating as the first analysis — then batch vehicle defaults
// fill any vehicle fields still lacking.
export function applySuggestionToDraft(draft = {}, suggestion = null, { vehicleDefaults = null } = {}) {
  if (!suggestion) return { draft: { ...draft }, appliedFields: [] };
  const current = {
    partName: draft.partName || '',
    category: draft.category || '',
    subcategory: draft.subcategory || '',
    position: draft.position || '',
    conditionGrade: draft.conditionGrade || '',
    partType: draft.partType || '',
    manufacturerCountry: draft.manufacturerCountry || '',
    make: draft.make || '',
    model: draft.model || ''
  };
  const { apply } = planPhotoPrefill(current, suggestion);
  let next = { ...draft, ...apply };
  if (vehicleDefaults) next = applyBatchVehicleDefaults(next, vehicleDefaults).draft;
  return { draft: next, appliedFields: Object.keys(apply) };
}

// Seller settings applied when a bulk draft is published, mirroring the
// old quick-capture publish: warranty days from the seller's policy for
// the category, insured-delivery terms, return terms = warranty label,
// and the profile's track-inventory preference.
export function bulkPublishDefaults({ profile = null, warrantyPolicy = null, category = '' } = {}) {
  const warrantyDays = resolveSellerWarrantyDaysForCategory(warrantyPolicy, category);
  return {
    trackInventory: Boolean(profile?.trackInventory),
    warrantyDays,
    deliveryTerms: DEFAULT_INSURED_DELIVERY_TERMS,
    returnTerms: formatWarrantyLabel(warrantyDays, 'ar')
  };
}

// A draft may only be published once the seller has reviewed it into a
// complete listing. Stricter checks ported from quick capture: canonical
// make/model, valid year/range, position when the part has one, engine
// CC when fitment depends on it, and a complete condition (grade for
// used, manufacturer country for new). Price is OPTIONAL (AI never
// suggests one): empty publishes as NULL («السعر عند التواصل») after a
// reminder confirm in the UI; an explicitly entered 0/negative price
// is an error.
// Low/medium-confidence AI drafts (confidence recorded at creation or
// retry time) additionally need the seller's explicit review confirm;
// drafts loaded from storage carry no confidence and publish on the
// seller's review of the card itself.
export function validateDraftForPublish(draft = {}) {
  const errors = [];
  const price = parseOptionalPrice(draft.price);
  if (!cleanText(draft.partName)) errors.push('اكتب اسم القطعة قبل النشر.');
  if (!price.ok) errors.push(price.error);
  const category = cleanText(draft.category);
  const subcategory = cleanText(draft.subcategory);
  if (!category || !isValidCategory(category)) errors.push('اختار التصنيف الرئيسي قبل النشر.');
  else if (!subcategory || !isValidSubcategory(category, subcategory)) errors.push('اختار نوع القطعة قبل النشر.');
  if (!cleanText(draft.make)) errors.push('اختار ماركة العربية قبل النشر.');
  if (!cleanText(draft.model)) errors.push('اختار موديل العربية قبل النشر.');
  if (cleanText(draft.make) && cleanText(draft.model)) {
    const vehicle = resolveCanonicalVehicle(draft.make, draft.model);
    if (!vehicle.makeEntry || (!vehicle.modelEntry && !vehicle.legacyFamily)) {
      errors.push('اختار ماركة وموديل عربيتين معروفين قبل النشر.');
    }
  }
  if (!parseYearField(draft.year).isValid) {
    errors.push('اكتب سنة الصنع أو نطاق سنوات صحيح قبل النشر (مثال: 2015-2022).');
  } else {
    const yearError = listingYearError({ make: draft.make, model: draft.model, year: draft.year });
    if (yearError) errors.push(yearError);
  }
  const positionType = getPartPositionType(subcategory, category);
  if (positionType !== POSITION_TYPES.NONE && !normalizePositionValue(draft.position, positionType)) {
    errors.push('اختار جهة القطعة قبل النشر.');
  }
  const engineCC = normalizeEngineCC(draft.engineCC);
  if (isListingEngineCCSensitive(draft) && (!engineCC || engineCC === 'all')) {
    errors.push('حدّد سعة المحرك للقطعة دي قبل النشر.');
  }
  if (!['used', 'new'].includes(draft.partType)) {
    errors.push('حدّد القطعة جديدة ولا مستعملة قبل النشر.');
  } else {
    const condition = validatePartCondition({
      partType: draft.partType,
      conditionGrade: draft.conditionGrade,
      manufacturerCountry: draft.manufacturerCountry
    });
    if (!condition.ok) {
      errors.push(draft.partType === 'new'
        ? 'اكتب بلد التصنيع للقطعة الجديدة قبل النشر.'
        : 'اختار حالة القطعة المستعملة قبل النشر.');
    }
  }
  if (draft.confidence && draft.confidence !== 'high' && !draft.confirmedReview) {
    errors.push('راجع بيانات القطعة دي وأكّد إنها صح قبل النشر.');
  }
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
