// Pure helpers for AI photo prefill (buyer custom request + seller creation).
// Suggestions are advisory: they only fill empty fields, never overwrite
// values the user typed, and low-confidence fields are left for review.

export const PHOTO_PREFILL_FIELDS = Object.freeze([
  'partName', 'category', 'subcategory', 'position',
  'conditionGrade', 'partType', 'make', 'model'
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
// server validates). Browser-only; throws Arabic errors for the UI.
export async function compressPhotoForAnalysis(file) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('اختار صورة صالحة للقطعة.');
  }
  if (file.size > 25 * 1024 * 1024) throw new Error('الصورة كبيرة جداً (الحد الأقصى 25 ميجابايت).');
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('تعذر قراءة الصورة.'));
      image.src = objectUrl;
    });
    const canvas = document.createElement('canvas');
    let scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('تعذر ضغط الصورة في هذا المتصفح.');
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.82, 0.7, 0.58, 0.46]) {
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
          if (!blob || blob.type !== 'image/webp') throw new Error('المتصفح لا يدعم ضغط صور WebP.');
          if (blob.size <= MAX_ANALYSIS_BYTES) return blob;
        }
        scale *= 0.75;
      }
      throw new Error('تعذر ضغط الصورة للتحليل.');
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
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
