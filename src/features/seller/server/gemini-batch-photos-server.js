// Shared server-side validation + model constants for AI photo analysis.
// The old multi-photo classify endpoint is gone (bulk listing analyses
// one photo per call via gemini-photo-prefill-server.js); what remains
// here is the image payload contract every analysis path shares:
// WebP only, <=250KB decoded, real RIFF/WEBP magic bytes.

export const BATCH_PHOTO_MODEL = 'gemini-3.1-flash-lite';
export const BATCH_PHOTO_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const MAX_PHOTOS = 5;
const MAX_PHOTO_BYTES = 250 * 1024;

export function validateBatchPhotoImages(images) {
  if (!Array.isArray(images) || images.length < 1 || images.length > MAX_PHOTOS) {
    throw new Error('اختر من صورة واحدة إلى خمس صور للتحليل.');
  }
  return images.map(image => {
    const data = typeof image?.data === 'string' ? image.data : '';
    if (image?.mimeType !== 'image/webp' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length > Math.ceil(MAX_PHOTO_BYTES / 3) * 4) {
      throw new Error('صورة التحليل غير صالحة أو أكبر من 250 كيلوبايت.');
    }
    const decoded = Buffer.from(data, 'base64');
    if (decoded.length < 12 || decoded.length > MAX_PHOTO_BYTES ||
        decoded.toString('ascii', 0, 4) !== 'RIFF' || decoded.toString('ascii', 8, 12) !== 'WEBP') {
      throw new Error('صيغة صورة التحليل غير صالحة.');
    }
    return { data, mimeType: 'image/webp' };
  });
}
