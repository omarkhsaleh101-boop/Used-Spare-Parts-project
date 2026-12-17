// Client-side stateless cloud object storage uploader (Cloudflare R2 / AWS S3 / Cloudinary / Supabase Storage)
// with graceful fallback to compressed inline JPEG if cloud storage is not yet provisioned.

import { DEFAULT_TIMEOUTS, fetchWithTimeout, withTimeout } from './network-guards.js';
import { apiUrl } from './api-client.js';
import { imageExtensionForType } from './src/lib/image-compress.js';

let cachedMediaConfig = null;
let cachedMediaConfigExpiresAt = 0;
const MEDIA_CONFIG_TTL_MS = 5 * 60_000;

export function clearCachedMediaConfig() {
  cachedMediaConfig = null;
  cachedMediaConfigExpiresAt = 0;
}

export async function getPublicMediaConfig({
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUTS.fetchMs,
  forceRefresh = false
} = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedMediaConfig && now < cachedMediaConfigExpiresAt) {
    return cachedMediaConfig;
  }

  try {
    const response = await fetchWithTimeout(apiUrl('/api/media/config'), { timeoutMs }, fetchImpl);
    if (response.ok) {
      const data = await response.json();
      cachedMediaConfig = data;
      cachedMediaConfigExpiresAt = now + MEDIA_CONFIG_TTL_MS;
      return data;
    }
  } catch {
    // Fall back to default Supabase Storage mode when running in static/offline environments
  }

  return { provider: 'supabase-storage', stateless: true };
}

/**
 * Uploads an already-validated and compressed spare-part photo directly from the
 * browser to Cloud Object Storage (S3/R2 -> Cloudinary -> Supabase Storage) so
 * uploaded files never touch the Node.js server's local disk.
 */
export async function uploadCompressedPhoto({
  blob,
  dataUrl,
  contentType = 'image/jpeg',
  sizeBytes = blob?.size || 0,
  getAccessToken = null,
  getIdToken = null,
  uploadToSupabaseStorage = null,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUTS.mediaUploadMs
} = {}) {
  const config = await getPublicMediaConfig({ fetchImpl });
  const resolveToken = typeof getAccessToken === 'function' ? getAccessToken : getIdToken;

  // 1. Direct-to-bucket upload via stateless S3 / Cloudflare R2 presigned PUT URL
  if (config?.provider === 's3' && blob && typeof resolveToken === 'function') {
    const accessToken = await resolveToken();
    if (accessToken) {
      const presignRes = await fetchWithTimeout(
        apiUrl(config.presignEndpoint || '/api/media/presign'),
        {
          method: 'POST',
          timeoutMs: DEFAULT_TIMEOUTS.fetchMs,
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${accessToken}`
          },
          body: JSON.stringify({ contentType, sizeBytes })
        },
        fetchImpl
      );
      if (presignRes.ok) {
        const presign = await presignRes.json();
        if (
          typeof presign?.uploadUrl === 'string' &&
          /^https?:\/\//i.test(presign.uploadUrl) &&
          typeof presign?.publicUrl === 'string' &&
          /^https?:\/\//i.test(presign.publicUrl)
        ) {
          const putRes = await fetchWithTimeout(
            presign.uploadUrl,
            {
              method: 'PUT',
              timeoutMs,
              headers: presign.headers || { 'Content-Type': contentType },
              body: blob
            },
            fetchImpl
          );
          if (putRes.ok) {
            return { url: presign.publicUrl, storage: 's3' };
          }
        }
      }
    }
  }

  // 2. Direct-to-Cloudinary upload using unsigned preset (never hits Node server disk)
  if (config?.provider === 'cloudinary' && config.cloudinary?.cloudName && config.cloudinary?.uploadPreset && blob) {
    const formData = new FormData();
    formData.append('file', blob, `spare-part.${imageExtensionForType(contentType)}`);
    formData.append('upload_preset', config.cloudinary.uploadPreset);
    if (config.cloudinary.folder) {
      formData.append('folder', config.cloudinary.folder);
    }
    const cloudUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudinary.cloudName)}/image/upload`;
    const uploadRes = await fetchWithTimeout(
      cloudUrl,
      { method: 'POST', timeoutMs, body: formData },
      fetchImpl
    );
    if (uploadRes.ok) {
      const payload = await uploadRes.json();
      if (typeof payload?.secure_url === 'string' && /^https?:\/\//i.test(payload.secure_url)) {
        return { url: payload.secure_url, storage: 'cloudinary' };
      }
    }
  }

  // 3. Direct-to-Supabase Storage upload (using public listing-photos bucket)
  if (blob && typeof uploadToSupabaseStorage === 'function') {
    try {
      const publicUrl = await withTimeout(
        () => uploadToSupabaseStorage(blob, contentType),
        timeoutMs,
        'storage:upload-photo'
      );
      if (publicUrl && /^https?:\/\//i.test(publicUrl)) {
        return { url: publicUrl, storage: 'supabase-storage' };
      }
    } catch (err) {
      console.warn('Supabase Storage unavailable; falling back to compressed inline preview:', err?.message || err);
    }
  }

  // 4. Safe fallback to compressed inline JPEG data URL if object storage isn't provisioned yet
  if (dataUrl) {
    return { url: dataUrl, storage: 'inline-fallback' };
  }
  if (blob && typeof FileReader !== 'undefined') {
    const fallbackDataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(new Error('تعذر تجهيز الصورة للرفع.'));
      reader.readAsDataURL(blob);
    });
    if (fallbackDataUrl) {
      return { url: fallbackDataUrl, storage: 'inline-fallback' };
    }
  }

  throw new Error('تعذر رفع صورة القطعة. يرجى المحاولة مرة أخرى.');
}
