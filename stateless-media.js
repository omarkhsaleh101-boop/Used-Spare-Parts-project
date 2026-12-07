// Server-side stateless cloud object storage (Cloudflare R2 / AWS S3 SigV4 / Cloudinary / Supabase Storage)
// and stateless Supabase JWT access token verification.
// Zero local disk writes and zero server-side user sessions.

import crypto from 'crypto';
import { ALLOWED_IMAGE_MIME_TYPES, MAX_IMAGE_FILE_BYTES } from './limits-and-guards.js';
import { verifySupabaseAccessToken } from './src/lib/supabase-server.js';

export { verifySupabaseAccessToken };

const MIME_TO_EXT = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif'
});

export function resolveMediaStorageConfig(env = process.env) {
  const forcedProvider = String(env.MEDIA_STORAGE_PROVIDER || '').trim().toLowerCase();

  const s3Endpoint = String(env.S3_ENDPOINT || '').trim().replace(/\/+$/, '');
  const s3Bucket = String(env.S3_BUCKET || '').trim();
  const s3AccessKeyId = String(env.S3_ACCESS_KEY_ID || '').trim();
  const s3SecretAccessKey = String(env.S3_SECRET_ACCESS_KEY || '').trim();
  const s3Region = String(env.S3_REGION || 'auto').trim();
  const s3PublicBaseUrl = String(env.S3_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  const hasS3 = Boolean(s3Endpoint && s3Bucket && s3AccessKeyId && s3SecretAccessKey);

  const cloudinaryCloudName = String(env.CLOUDINARY_CLOUD_NAME || '').trim();
  const cloudinaryUploadPreset = String(env.CLOUDINARY_UPLOAD_PRESET || '').trim();
  const cloudinaryFolder = String(env.CLOUDINARY_FOLDER || 'souq-alasli/listings').trim();
  const hasCloudinary = Boolean(cloudinaryCloudName && cloudinaryUploadPreset);

  let provider = 'supabase-storage';
  if (forcedProvider === 's3' && hasS3) {
    provider = 's3';
  } else if (forcedProvider === 'cloudinary' && hasCloudinary) {
    provider = 'cloudinary';
  } else if (forcedProvider === 'supabase-storage') {
    provider = 'supabase-storage';
  } else if (!forcedProvider) {
    if (hasS3) provider = 's3';
    else if (hasCloudinary) provider = 'cloudinary';
  }

  return {
    provider,
    s3: hasS3 ? {
      endpoint: s3Endpoint,
      bucket: s3Bucket,
      region: s3Region,
      accessKeyId: s3AccessKeyId,
      secretAccessKey: s3SecretAccessKey,
      publicBaseUrl: s3PublicBaseUrl || `${s3Endpoint}/${s3Bucket}`
    } : null,
    cloudinary: hasCloudinary ? {
      cloudName: cloudinaryCloudName,
      uploadPreset: cloudinaryUploadPreset,
      folder: cloudinaryFolder
    } : null
  };
}

export function buildPublicMediaConfig(env = process.env) {
  const cfg = resolveMediaStorageConfig(env);
  const base = {
    provider: cfg.provider,
    stateless: true,
    maxFileBytes: MAX_IMAGE_FILE_BYTES,
    allowedMimeTypes: [...ALLOWED_IMAGE_MIME_TYPES]
  };
  if (cfg.provider === 'cloudinary' && cfg.cloudinary) {
    base.cloudinary = {
      cloudName: cfg.cloudinary.cloudName,
      uploadPreset: cfg.cloudinary.uploadPreset,
      folder: cfg.cloudinary.folder
    };
  }
  if (cfg.provider === 's3') {
    base.presignEndpoint = '/api/media/presign';
  }
  return base;
}

export function buildSafeObjectKey({
  uid,
  contentType = 'image/jpeg',
  now = new Date(),
  uuid = crypto.randomUUID()
} = {}) {
  const safeUid = String(uid || 'seller').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'seller';
  const normalizedType = String(contentType || '').trim().toLowerCase();
  const ext = MIME_TO_EXT[normalizedType];
  if (!ext) {
    throw new Error('صيغة الصورة غير مدعومة.');
  }
  const safeUuid = String(uuid).replace(/[^a-zA-Z0-9-]/g, '');
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `listings/${safeUid}/${yyyy}/${mm}/${safeUuid}.${ext}`;
}

const ORDER_PROOF_MIME_TO_EXT = Object.freeze({
  ...MIME_TO_EXT,
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/3gpp': '3gp'
});

export function buildSafeOrderProofObjectKey({
  orderId,
  contentType = 'image/jpeg',
  now = new Date(),
  uuid = crypto.randomUUID()
} = {}) {
  const safeOrderId = String(orderId || 'order').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'order';
  const normalizedType = String(contentType || '').trim().toLowerCase();
  const ext = ORDER_PROOF_MIME_TO_EXT[normalizedType];
  if (!ext) {
    throw new Error('صيغة الصورة أو الفيديو غير مدعومة.');
  }
  const safeUuid = String(uuid).replace(/[^a-zA-Z0-9-]/g, '');
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `order-proofs/${safeOrderId}/${yyyy}/${mm}/${safeUuid}.${ext}`;
}

function hmacSha256(key, data, encoding) {
  const hmac = crypto.createHmac('sha256', key).update(data, 'utf8');
  return encoding ? hmac.digest(encoding) : hmac.digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Generates an AWS Signature Version 4 presigned PUT URL compatible with
 * Cloudflare R2, AWS S3, and any S3-compatible cloud object storage.
 */
export function createS3PresignedPutUrl({
  endpoint,
  region = 'auto',
  bucket,
  accessKeyId,
  secretAccessKey,
  objectKey,
  contentType = 'image/jpeg',
  expiresSeconds = 300,
  publicBaseUrl,
  now = new Date()
}) {
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey || !objectKey) {
    throw new Error('Missing required S3/R2 configuration for presigned upload.');
  }
  const parsedEndpoint = new URL(endpoint);
  const isLoopback = parsedEndpoint.hostname === 'localhost' || parsedEndpoint.hostname === '127.0.0.1';
  if (parsedEndpoint.protocol !== 'https:' && !(parsedEndpoint.protocol === 'http:' && isLoopback)) {
    throw new Error('S3/R2 endpoint must use https:// for presigned uploads.');
  }
  const host = parsedEndpoint.host;
  const normalizedKey = String(objectKey).replace(/^\/+/, '');
  const encodedKeyPath = normalizedKey.split('/').map(encodeRfc3986).join('/');
  const canonicalUri = `/${encodeRfc3986(bucket)}/${encodedKeyPath}`;

  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const amzDate = `${iso.slice(0, 8)}T${iso.slice(9, 15)}Z`;
  const dateStamp = iso.slice(0, 8);
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const clampedExpires = Math.max(60, Math.min(900, Math.floor(Number(expiresSeconds) || 300)));

  const queryParams = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(clampedExpires)],
    ['X-Amz-SignedHeaders', 'content-type;host']
  ];
  const canonicalQueryString = queryParams
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .sort()
    .join('&');

  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\n`;
  const canonicalRequest = [
    'PUT',
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    'content-type;host',
    'UNSIGNED-PAYLOAD'
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = hmacSha256(kSigning, stringToSign, 'hex');

  const uploadUrl = `${parsedEndpoint.origin}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signature}`;
  const resolvedBase = (publicBaseUrl || `${parsedEndpoint.origin}/${bucket}`).replace(/\/+$/, '');
  const publicUrl = `${resolvedBase}/${encodedKeyPath}`;

  return {
    uploadUrl,
    publicUrl,
    objectKey: normalizedKey,
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    expiresInSeconds: clampedExpires
  };
}
