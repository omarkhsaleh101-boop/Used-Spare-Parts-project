// Shared client-side image compression for photo uploads (listing photos,
// order-capture proof photos, AI analysis payloads, batch capture).
//
// Phone photos are often 3-8MB / 4000px+, which is slow to upload on mobile
// data and wasteful to store for a marketplace listing. This helper downscales
// to a sane max dimension and re-encodes as WebP (JPEG where WebP encoding is
// unsupported) targeting a byte budget, while never breaking the upload flow:
// any failure (unsupported browser, undecodable file, encoder error) resolves
// with the original file so callers can upload it as-is and let the existing
// server-side size/type validation remain the authority.
//
// Orientation: createImageBitmap with imageOrientation:'from-image' bakes the
// EXIF rotation into the pixels; the <img> fallback relies on the browser's
// default EXIF-aware rendering, which canvas drawImage honours in modern
// browsers. Either way the uploaded copy is upright and carries no EXIF.
//
// The sizing/decision logic is pure and exported for tests; only
// compressImage/blobToDataUrl touch browser APIs, and both degrade safely
// outside a browser.

export const IMAGE_COMPRESS_DEFAULTS = Object.freeze({
  maxDimension: 1600,
  targetBytes: 400 * 1024,
  quality: 0.8,
  mimeTypes: Object.freeze(['image/webp', 'image/jpeg'])
});

// Types a browser can display inline without conversion. An original in one of
// these is an acceptable fallback; HEIC/HEIF originals are not (most buyer
// browsers cannot render them), so an encoded copy is preferred even when it
// is not smaller than the original.
const WEB_SAFE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const ENCODABLE_TYPES = new Set(['image/webp', 'image/jpeg']);
const EXTENSION_BY_TYPE = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif'
});

export function imageExtensionForType(contentType) {
  return EXTENSION_BY_TYPE[String(contentType || '').trim().toLowerCase()] || 'jpg';
}

export function normalizeCompressOptions(options = {}) {
  const maxDimension = Math.round(Number(options.maxDimension));
  const targetBytes = Math.round(Number(options.targetBytes));
  const quality = Number(options.quality);
  const mimeTypes = (Array.isArray(options.mimeTypes) ? options.mimeTypes : [])
    .map(type => String(type || '').trim().toLowerCase())
    .filter(type => ENCODABLE_TYPES.has(type));
  return {
    maxDimension: Number.isFinite(maxDimension) && maxDimension >= 64
      ? Math.min(maxDimension, 4096)
      : IMAGE_COMPRESS_DEFAULTS.maxDimension,
    targetBytes: Number.isFinite(targetBytes) && targetBytes >= 10 * 1024
      ? targetBytes
      : IMAGE_COMPRESS_DEFAULTS.targetBytes,
    quality: Number.isFinite(quality) && quality > 0
      ? Math.min(0.95, Math.max(0.3, quality))
      : IMAGE_COMPRESS_DEFAULTS.quality,
    mimeTypes: mimeTypes.length ? [...new Set(mimeTypes)] : [...IMAGE_COMPRESS_DEFAULTS.mimeTypes],
    // Uploads preserve animated GIFs; strict payloads (AI analysis) that must
    // be a single WebP frame opt in to flattening them.
    encodeGif: options.encodeGif === true
  };
}

// Fit width/height inside maxDimension on the longest side; never upscale.
export function scaledDimensions(width, height, maxDimension = IMAGE_COMPRESS_DEFAULTS.maxDimension) {
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  const limit = Math.max(1, Math.round(Number(maxDimension) || IMAGE_COMPRESS_DEFAULTS.maxDimension));
  const scale = Math.min(1, limit / Math.max(w, h));
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    scale
  };
}

// Decide whether a decoded image needs re-encoding at all. Already-small
// files in an acceptable output format are uploaded untouched (no quality
// loss, no wasted CPU); GIFs are never flattened by canvas.
export function planImageCompression({ width, height, sizeBytes, type } = {}, options = {}) {
  const opts = normalizeCompressOptions(options);
  const mimeType = String(type || '').trim().toLowerCase();
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  const hasDimensions = Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0;
  const target = hasDimensions
    ? scaledDimensions(w, h, opts.maxDimension)
    : { width: null, height: null, scale: null };

  if (mimeType && !mimeType.startsWith('image/')) {
    return { action: 'skip', reason: 'unsupported-type', ...target };
  }
  if (mimeType === 'image/gif' && !opts.encodeGif) {
    return { action: 'skip', reason: 'animated-gif', ...target };
  }
  const size = Number(sizeBytes);
  if (
    hasDimensions &&
    Number.isFinite(size) && size > 0 && size <= opts.targetBytes &&
    Math.max(w, h) <= opts.maxDimension &&
    opts.mimeTypes.includes(mimeType)
  ) {
    return { action: 'skip', reason: 'already-small', ...target };
  }
  return { action: 'compress', reason: hasDimensions ? 'needs-compression' : 'unknown-dimensions', ...target };
}

// Quality steps tried at each scale, from the requested quality downwards.
export function qualityLadder(startQuality = IMAGE_COMPRESS_DEFAULTS.quality) {
  const start = Math.min(0.95, Math.max(0.3, Number(startQuality) || IMAGE_COMPRESS_DEFAULTS.quality));
  const ladder = [];
  for (let quality = start; quality >= 0.44; quality -= 0.08) {
    ladder.push(Number(quality.toFixed(2)));
  }
  if (!ladder.length) ladder.push(Number(start.toFixed(2)));
  return ladder;
}

// Choose between encoded candidates ({blob-like {size,type}, width, height})
// and the original file. A candidate inside the byte budget always wins (the
// budget is what upload/storage costs care about); otherwise the smallest
// candidate wins only when it actually beats the original, or when the
// original is not web-displayable (HEIC/HEIF) and any encoded copy is better.
export function pickEncodedCandidate(candidates = [], { targetBytes, originalSize, originalType } = {}) {
  const usable = (Array.isArray(candidates) ? candidates : [])
    .filter(candidate => candidate?.blob && Number(candidate.blob.size) > 0);
  if (!usable.length) return null;
  const target = Number(targetBytes) || IMAGE_COMPRESS_DEFAULTS.targetBytes;
  const withinTarget = usable.find(candidate => candidate.blob.size <= target);
  if (withinTarget) return withinTarget;
  const smallest = usable.reduce((best, candidate) => (candidate.blob.size < best.blob.size ? candidate : best));
  const originalBytes = Number(originalSize);
  const originalIsWebSafe = WEB_SAFE_TYPES.has(String(originalType || '').trim().toLowerCase());
  if (!originalIsWebSafe) return smallest;
  if (Number.isFinite(originalBytes) && smallest.blob.size < originalBytes) return smallest;
  return null;
}

function originalResult(file, reason, dimensions = {}) {
  return {
    blob: file || null,
    contentType: String(file?.type || '').trim().toLowerCase(),
    compressed: false,
    skipped: reason === 'already-small' || reason === 'animated-gif',
    reason,
    width: dimensions.width || null,
    height: dimensions.height || null,
    originalWidth: dimensions.width || null,
    originalHeight: dimensions.height || null,
    originalSize: Number(file?.size) || 0
  };
}

async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      // Bake EXIF orientation into the pixels where supported.
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
    } catch {
      try {
        const bitmap = await createImageBitmap(file);
        return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
      } catch {
        // Fall through to the <img> decoder (e.g. HEIC on Safari).
      }
    }
  }
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Image === 'undefined') {
    throw new Error('image decoding is not available in this environment');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('could not decode image'));
      image.src = objectUrl;
    });
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      close: () => URL.revokeObjectURL(objectUrl)
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise(resolve => {
    try {
      canvas.toBlob(blob => resolve(blob || null), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Compress an image File/Blob for upload. Never rejects for decode/encode
 * problems: the result then carries the original file with compressed:false
 * and a machine-readable reason, so strict callers (AI analysis, batch
 * capture) can still enforce their own limits while upload callers simply
 * proceed with the original.
 *
 * @returns {Promise<{blob, contentType, compressed, skipped, reason,
 *   width, height, originalWidth, originalHeight, originalSize}>}
 */
export async function compressImage(file, options = {}) {
  const opts = normalizeCompressOptions(options);
  if (!file || typeof file !== 'object' || !(Number(file.size) > 0)) {
    return originalResult(file, 'invalid-file');
  }
  const type = String(file.type || '').trim().toLowerCase();
  if (type && !type.startsWith('image/')) return originalResult(file, 'unsupported-type');
  if (type === 'image/gif' && !opts.encodeGif) return originalResult(file, 'animated-gif');
  if (typeof document === 'undefined') return originalResult(file, 'no-browser-support');

  let decoded = null;
  let canvas = null;
  try {
    try {
      decoded = await decodeImage(file);
    } catch {
      return originalResult(file, 'decode-failed');
    }
    const { width: originalWidth, height: originalHeight } = decoded;
    if (!(originalWidth > 0) || !(originalHeight > 0)) {
      return originalResult(file, 'decode-failed');
    }

    const plan = planImageCompression(
      { width: originalWidth, height: originalHeight, sizeBytes: file.size, type },
      opts
    );
    if (plan.action === 'skip') {
      return originalResult(file, plan.reason, { width: originalWidth, height: originalHeight });
    }

    canvas = document.createElement('canvas');
    const candidates = [];
    let encodeType = null; // first mime type the browser actually honours
    const scales = [1, 0.85, 0.7, 0.55];
    for (const scale of scales) {
      const width = Math.max(1, Math.round(plan.width * scale));
      const height = Math.max(1, Math.round(plan.height * scale));
      // Avoid shrinking a small image into mush chasing the byte budget.
      if (scale < 1 && Math.max(width, height) < 320 && Math.max(plan.width, plan.height) >= 320) break;
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return originalResult(file, 'encode-failed', { width: originalWidth, height: originalHeight });
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';

      const draw = flatten => {
        context.clearRect(0, 0, width, height);
        if (flatten) {
          // JPEG has no alpha: composite transparency onto white, not black.
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, width, height);
        }
        context.drawImage(decoded.source, 0, 0, width, height);
      };

      for (const quality of qualityLadder(opts.quality)) {
        if (!encodeType) {
          // Probe mime support once: browsers without WebP encoding silently
          // return a PNG blob instead, which must not be uploaded as WebP.
          for (const mimeType of opts.mimeTypes) {
            draw(mimeType === 'image/jpeg');
            const blob = await canvasToBlob(canvas, mimeType, quality);
            if (blob && blob.type === mimeType) {
              encodeType = mimeType;
              candidates.push({ blob, width, height });
              break;
            }
          }
          if (!encodeType) {
            return originalResult(file, 'encode-failed', { width: originalWidth, height: originalHeight });
          }
        } else {
          draw(encodeType === 'image/jpeg');
          const blob = await canvasToBlob(canvas, encodeType, quality);
          if (blob && blob.type === encodeType) candidates.push({ blob, width, height });
        }
        const latest = candidates[candidates.length - 1];
        if (latest && latest.blob.size <= opts.targetBytes) {
          return {
            blob: latest.blob,
            contentType: latest.blob.type,
            compressed: true,
            skipped: false,
            reason: 'compressed',
            width: latest.width,
            height: latest.height,
            originalWidth,
            originalHeight,
            originalSize: file.size
          };
        }
      }
    }

    const picked = pickEncodedCandidate(candidates, {
      targetBytes: opts.targetBytes,
      originalSize: file.size,
      originalType: type
    });
    if (!picked) {
      return originalResult(file, 'not-smaller', { width: originalWidth, height: originalHeight });
    }
    return {
      blob: picked.blob,
      contentType: picked.blob.type,
      compressed: true,
      skipped: false,
      reason: picked.blob.size <= opts.targetBytes ? 'compressed' : 'compressed-over-target',
      width: picked.width,
      height: picked.height,
      originalWidth,
      originalHeight,
      originalSize: file.size
    };
  } catch {
    return originalResult(file, 'encode-failed', {
      width: decoded?.width || null,
      height: decoded?.height || null
    });
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    decoded?.close?.();
  }
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('FileReader is not available in this environment'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('could not read image data'));
    reader.readAsDataURL(blob);
  });
}
