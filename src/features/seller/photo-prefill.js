import { compressImage } from '../../shared/lib/image-compress.js';

// Pure helpers for AI photo prefill (buyer custom request + seller creation).
// Suggestions are advisory: they only fill empty fields, never overwrite
// values the user typed, and low-confidence fields are left for review.

export const PHOTO_PREFILL_FIELDS = Object.freeze([
  'partName', 'category', 'subcategory', 'position',
  'conditionGrade', 'partType', 'manufacturerCountry', 'make', 'model'
]);

function fieldConfidence(suggestion, field) {
  const value = suggestion?.confidences?.[field] || suggestion?.confidence;
  return ['high', 'medium', 'low'].includes(value) ? value : 'low';
}

export function planPhotoPrefill(current = {}, suggestion = {}) {
  const apply = {};
  const review = [];
  for (const field of PHOTO_PREFILL_FIELDS) {
    const value = String(suggestion?.[field] || '').trim();
    if (!value) continue;
    if (String(current?.[field] || '').trim()) continue; // never overwrite user input
    const confidence = fieldConfidence(suggestion, field);
    // Vehicle identity from a part photo is guessy: only when confident.
    const required = (field === 'make' || field === 'model') ? 'high' : 'medium';
    const rank = { low: 0, medium: 1, high: 2 };
    if (rank[confidence] >= rank[required]) apply[field] = value;
    else review.push(field);
  }
  // Category without its subcategory (or vice versa) is not a valid pair.
  if (apply.category && !apply.subcategory && !String(current?.subcategory || '').trim()) {
    delete apply.category;
    if (!review.includes('category')) review.push('category');
  }
  if (apply.subcategory && !apply.category && !String(current?.category || '').trim()) {
    delete apply.subcategory;
    if (!review.includes('subcategory')) review.push('subcategory');
  }
  return { apply, review };
}

export function buildBuyerPartDescription(suggestion = {}) {
  const lines = [];
  const partName = String(suggestion.partName || '').trim();
  const category = String(suggestion.category || '').trim();
  const subcategory = String(suggestion.subcategory || '').trim();
  const position = String(suggestion.positionLabel || suggestion.position || '').trim();
  if (partName) lines.push(`القطعة: ${partName}`);
  if (subcategory && subcategory !== partName) lines.push(`نوع القطعة: ${subcategory}`);
  if (category) lines.push(`التصنيف: ${category}`);
  if (position) lines.push(`الجهة: ${position}`);
  return lines.join('\n').slice(0, 1000);
}

const MAX_ANALYSIS_BYTES = 250 * 1024;

// Compress an image File to a <=250KB WebP for analysis (same limits the
// server validates), via the shared image helper. This payload is separate
// from the stored listing photo, which is compressed once at upload time to
// the larger 1600px/<400KB budget, so analysis never double-compresses it.
// Browser-only; throws Arabic errors for the UI.
export async function compressPhotoForAnalysis(file) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('اختار صورة صالحة للقطعة.');
  }
  if (file.size > 25 * 1024 * 1024) throw new Error('الصورة كبيرة جداً (الحد الأقصى 25 ميجابايت).');
  const result = await compressImage(file, {
    maxDimension: 1280,
    targetBytes: MAX_ANALYSIS_BYTES,
    mimeTypes: ['image/webp'],
    encodeGif: true
  });
  if (result.blob && result.blob.type === 'image/webp' && result.blob.size <= MAX_ANALYSIS_BYTES) {
    return result.blob;
  }
  if (result.reason === 'decode-failed') throw new Error('تعذر قراءة الصورة.');
  if (result.reason === 'encode-failed') throw new Error('المتصفح لا يدعم ضغط صور WebP.');
  throw new Error('تعذر ضغط الصورة للتحليل.');
}

export async function photoAnalysisPayload(file) {
  const blob = await compressPhotoForAnalysis(file);
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة للتحليل.'));
    reader.readAsDataURL(blob);
  });
  return { mimeType: 'image/webp', data: dataUrl.split(',')[1] || '' };
}
