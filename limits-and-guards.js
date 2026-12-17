// Shared payload, file size, and lightweight client rate-limit guards.
// Zero external dependencies so this module works in both Node.js and browser ESM.

export const MAX_JSON_BODY_SIZE = '1mb';
export const MAX_JSON_BODY_BYTES = 1024 * 1024;

export const MAX_IMAGE_FILE_BYTES = 5 * 1024 * 1024; // 5 MB max per uploaded photo
export const ALLOWED_IMAGE_MIME_TYPES = Object.freeze([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif'
]);
const ALLOWED_IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp|gif|heic|heif)$/i;

export const MAX_PHOTOS_PER_LISTING = 5;
export const MAX_IMAGE_DATA_URL_LENGTH = 220_000;
export const MAX_TOTAL_PHOTOS_DATA_URL_LENGTH = 750_000;
export const MAX_LISTING_PAYLOAD_BYTES = 900_000; // Stays safely under the 1 MiB single-request JSON payload budget

export const MAX_CSV_FILE_BYTES = 2 * 1024 * 1024; // 2 MB max CSV upload
export const MAX_XLSX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB max Excel (.xlsx) upload
export const MAX_CSV_IMPORT_ROWS = 500;

export const DEFAULT_RATE_LIMITS = Object.freeze({
  authWindowMs: 15 * 60 * 1000,
  authMax: 40,
  searchWindowMs: 60 * 1000,
  searchMax: 120,
  listingWriteWindowMs: 15 * 60 * 1000,
  listingWriteMax: 40,
  clientErrorWindowMs: 15 * 60 * 1000,
  clientErrorMax: 10,
  customRequestWindowMs: 15 * 60 * 1000,
  customRequestMax: 5,
  sellerPresignWindowMs: 60 * 60 * 1000,
  sellerPresignMax: 25,
  sellerScanWindowMs: 60 * 60 * 1000,
  sellerScanMax: 30,
  sellerBulkPhotoWindowMs: 60 * 60 * 1000,
  sellerBulkPhotoMax: 120,
  sellerXlsxWindowMs: 60 * 60 * 1000,
  sellerXlsxMax: 20,
  generalWindowMs: 60 * 1000,
  generalMax: 300
});

const utf8Encoder = new TextEncoder();

export function estimateJsonPayloadBytes(payload) {
  return utf8Encoder.encode(JSON.stringify(payload ?? null)).byteLength;
}

export function validateImageFile(file, { maxBytes = MAX_IMAGE_FILE_BYTES } = {}) {
  if (!file || typeof file !== 'object') {
    throw new Error('اختر ملف صورة صالحًا (JPG أو PNG أو WebP).');
  }

  const mimeType = String(file.type || '').trim().toLowerCase();
  const fileName = String(file.name || '').trim();
  const hasAllowedMime = mimeType !== '' && ALLOWED_IMAGE_MIME_TYPES.includes(mimeType);
  const hasAllowedFallbackExt = mimeType === '' && ALLOWED_IMAGE_EXTENSION_RE.test(fileName);

  if (!hasAllowedMime && !hasAllowedFallbackExt) {
    throw new Error('صيغة الصورة غير مدعومة. اختر صورة بصيغة JPG أو PNG أو WebP.');
  }

  if (typeof file.size === 'number') {
    if (file.size <= 0) {
      throw new Error('ملف الصورة فارغ. اختر صورة صالحة.');
    }
    if (file.size > maxBytes) {
      const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
      throw new Error(`حجم الصورة يتجاوز الحد الأقصى المسموح به (${maxMb} ميجابايت). اختر صورة أصغر.`);
    }
  }

  return { valid: true };
}

export function validateListingPhotos(
  photoUrls,
  {
    maxCount = MAX_PHOTOS_PER_LISTING,
    maxTotalInlineLength = MAX_TOTAL_PHOTOS_DATA_URL_LENGTH
  } = {}
) {
  if (photoUrls == null) {
    return { valid: true, count: 0, totalInlineLength: 0 };
  }
  if (!Array.isArray(photoUrls)) {
    throw new Error('قائمة الصور غير صالحة.');
  }
  if (photoUrls.length > maxCount) {
    throw new Error(`يمكنك رفع حتى ${maxCount} صور كحد أقصى لكل قطعة.`);
  }

  let totalInlineLength = 0;
  for (const item of photoUrls) {
    if (typeof item !== 'string') {
      throw new Error('تنسيق إحدى الصور غير صالح.');
    }
    if (item.startsWith('data:')) {
      totalInlineLength += item.length;
    }
  }

  if (totalInlineLength > maxTotalInlineLength) {
    throw new Error('إجمالي حجم الصور المرفوعة كبير جدًا. قلّل عدد الصور أو اختر صورًا أصغر.');
  }

  return { valid: true, count: photoUrls.length, totalInlineLength };
}

export function assertListingPayloadSize(payload, { maxBytes = MAX_LISTING_PAYLOAD_BYTES } = {}) {
  if (payload && Array.isArray(payload.photoUrls)) {
    validateListingPhotos(payload.photoUrls);
  }
  const bytes = estimateJsonPayloadBytes(payload);
  if (bytes > maxBytes) {
    const maxKb = Math.round(maxBytes / 1024);
    throw new Error(`حجم بيانات الإعلان يتجاوز الحد الأقصى المسموح به (${maxKb} كيلوبايت). قلّل عدد الصور أو طول النص.`);
  }
  return bytes;
}

export function validateCsvFile(file, { maxBytes = MAX_CSV_FILE_BYTES } = {}) {
  if (!file || typeof file !== 'object') {
    throw new Error('يرجى اختيار ملف بصيغة CSV (.csv).');
  }
  const fileName = String(file.name || '').trim().toLowerCase();
  const mimeType = String(file.type || '').trim().toLowerCase();
  const isCsv = fileName.endsWith('.csv') || mimeType === 'text/csv' || mimeType === 'application/vnd.ms-excel';
  if (!isCsv) {
    throw new Error('يرجى اختيار ملف بصيغة CSV (.csv).');
  }
  if (typeof file.size === 'number') {
    if (file.size <= 0) {
      throw new Error('ملف CSV فارغ.');
    }
    if (file.size > maxBytes) {
      const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
      throw new Error(`حجم ملف CSV يتجاوز الحد الأقصى المسموح به (${maxMb} ميجابايت).`);
    }
  }
  return { valid: true };
}

export function validateSpreadsheetFile(
  file,
  { maxCsvBytes = MAX_CSV_FILE_BYTES, maxXlsxBytes = MAX_XLSX_FILE_BYTES } = {}
) {
  if (!file || typeof file !== 'object') {
    throw new Error('يرجى اختيار ملف بصيغة Excel (.xlsx) أو CSV (.csv).');
  }
  const fileName = String(file.name || '').trim().toLowerCase();
  const mimeType = String(file.type || '').trim().toLowerCase();
  const isXlsx =
    fileName.endsWith('.xlsx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const isCsv =
    !isXlsx &&
    (fileName.endsWith('.csv') || mimeType === 'text/csv' || mimeType === 'application/vnd.ms-excel');

  if (!isXlsx && !isCsv) {
    throw new Error('صيغة الملف غير مدعومة. يرجى اختيار ملف Excel (.xlsx) أو CSV (.csv).');
  }

  const maxBytes = isXlsx ? maxXlsxBytes : maxCsvBytes;
  if (typeof file.size === 'number') {
    if (file.size <= 0) {
      throw new Error(isXlsx ? 'ملف Excel فارغ.' : 'ملف CSV فارغ.');
    }
    if (file.size > maxBytes) {
      const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
      throw new Error(
        isXlsx
          ? `حجم ملف Excel يتجاوز الحد الأقصى المسموح به (${maxMb} ميجابايت).`
          : `حجم ملف CSV يتجاوز الحد الأقصى المسموح به (${maxMb} ميجابايت).`
      );
    }
  }
  return { valid: true, format: isXlsx ? 'xlsx' : 'csv' };
}

export function assertCsvTextSize(text, { maxBytes = MAX_CSV_FILE_BYTES } = {}) {
  if (typeof text !== 'string') {
    throw new Error('محتوى ملف CSV غير صالح.');
  }
  const bytes = utf8Encoder.encode(text).byteLength;
  if (bytes > maxBytes) {
    const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    throw new Error(`حجم ملف CSV يتجاوز الحد الأقصى المسموح به (${maxMb} ميجابايت).`);
  }
  return bytes;
}

export function createClientRateLimiter({
  maxAttempts = 5,
  windowMs = 60_000,
  maxKeys = 500,
  now = () => Date.now()
} = {}) {
  const buckets = new Map();

  function sweepExpired(currentTime) {
    const cutoff = currentTime - windowMs;
    for (const [k, entries] of buckets) {
      const fresh = entries.filter(timestamp => timestamp > cutoff);
      if (fresh.length === 0) buckets.delete(k);
      else buckets.set(k, fresh);
    }
    while (buckets.size >= maxKeys) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  function prune(key, currentTime) {
    const entries = buckets.get(key) || [];
    const cutoff = currentTime - windowMs;
    const active = entries.filter(timestamp => timestamp > cutoff);
    if (active.length === 0) {
      buckets.delete(key);
    } else {
      buckets.set(key, active);
    }
    return active;
  }

  function check(key = 'default') {
    const currentTime = now();
    if (!buckets.has(key) && buckets.size >= maxKeys) {
      sweepExpired(currentTime);
    }
    const active = prune(key, currentTime);
    if (active.length >= maxAttempts) {
      const oldest = active[0];
      const retryAfterMs = Math.max(0, oldest + windowMs - currentTime);
      return { allowed: false, remaining: 0, retryAfterMs };
    }
    active.push(currentTime);
    buckets.delete(key);
    buckets.set(key, active);
    return {
      allowed: true,
      remaining: Math.max(0, maxAttempts - active.length),
      retryAfterMs: 0
    };
  }

  function consumeOrThrow(key, customMessage) {
    const result = check(key);
    if (!result.allowed) {
      const retrySeconds = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
      const err = new Error(
        customMessage || `تم تنفيذ محاولات كثيرة خلال وقت قصير. يرجى الانتظار ${retrySeconds} ثانية ثم المحاولة مرة أخرى.`
      );
      err.code = 'client/rate-limited';
      err.retryAfterSeconds = retrySeconds;
      throw err;
    }
    return result;
  }

  function reset(key) {
    if (key === undefined) {
      buckets.clear();
      return;
    }
    buckets.delete(key);
  }

  return { check, consumeOrThrow, reset };
}
