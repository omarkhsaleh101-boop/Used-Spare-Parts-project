// Server-only Supabase admin client utility.
// Reads SUPABASE_SECRET_KEY (sb_secret_...) exclusively from process.env.
// NEVER serve this file to browsers or expose SUPABASE_SECRET_KEY in public configs.

import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { DEFAULT_TIMEOUTS, fetchWithTimeout } from '../../../network-guards.js';

export const DEFAULT_SUPABASE_URL = 'https://bnmkyitgqwlmndhjxncp.supabase.co';
export const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_pwahq-30rcDEQsKO2NP0oA_xAuF7ZnF';

let cachedAdminClient = null;
let cachedAdminKeyFingerprint = '';

const MAX_VERIFIED_TOKEN_CACHE_ENTRIES = 500;
const MAX_VERIFIED_TOKEN_CACHE_TTL_MS = 30_000;
const verifiedTokenCache = new Map();

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function parseJwtExpiryMs(rawToken) {
  try {
    const payloadSegment = rawToken.split('.')[1];
    if (!payloadSegment) return null;
    const normalized = payloadSegment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const decoded = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    const expSeconds = Number(decoded?.exp);
    return Number.isFinite(expSeconds) && expSeconds > 0 ? expSeconds * 1000 : null;
  } catch {
    return null;
  }
}

export function clearVerifiedTokenCacheForTesting() {
  verifiedTokenCache.clear();
}

export function resolvePublicSupabaseEnv(env = process.env) {
  const supabaseUrl = String(
    env.SUPABASE_URL ||
    env.VITE_SUPABASE_URL ||
    env.NEXT_PUBLIC_SUPABASE_URL ||
    DEFAULT_SUPABASE_URL
  ).trim().replace(/\/+$/, '');

  const supabasePublishableKey = String(
    env.SUPABASE_PUBLISHABLE_KEY ||
    env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    DEFAULT_SUPABASE_PUBLISHABLE_KEY
  ).trim();

  return {
    supabaseUrl,
    supabasePublishableKey
  };
}

export function getSupabaseAdminClient(env = process.env) {
  if (typeof window !== 'undefined') {
    throw new Error('getSupabaseAdminClient must only run on the server.');
  }

  const { supabaseUrl } = resolvePublicSupabaseEnv(env);
  const secretKey = String(env.SUPABASE_SECRET_KEY || '').trim();
  if (!secretKey) {
    throw new Error('SUPABASE_SECRET_KEY is not configured on the server.');
  }

  const fingerprint = `${supabaseUrl}::${sha256Hex(secretKey)}`;
  if (cachedAdminClient && cachedAdminKeyFingerprint === fingerprint) {
    return cachedAdminClient;
  }

  cachedAdminClient = createClient(supabaseUrl, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });
  cachedAdminKeyFingerprint = fingerprint;
  return cachedAdminClient;
}

/**
 * Verifies a Supabase user access token (JWT) against the Supabase Auth API.
 * Uses SUPABASE_SECRET_KEY if configured on the server, otherwise uses the
 * project's publishable key with the caller's Bearer token to call /auth/v1/user.
 * Caches verified results in a bounded short-TTL LRU map (clamped to JWT exp).
 */
export async function verifySupabaseAccessToken(
  token,
  {
    env = process.env,
    fetchImpl = globalThis.fetch,
    signal = undefined,
    useCache = undefined,
    now = () => Date.now()
  } = {}
) {
  const rawToken = String(token || '').trim();
  const parts = rawToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    const err = new Error('رمز المصادقة غير صالح.');
    err.status = 401;
    throw err;
  }

  const { supabaseUrl, supabasePublishableKey } = resolvePublicSupabaseEnv(env);
  const apiKey = String(env.SUPABASE_SECRET_KEY || '').trim() || supabasePublishableKey;
  if (!supabaseUrl || !apiKey) {
    const err = new Error('إعدادات Supabase غير مكتملة على الخادم.');
    err.status = 500;
    throw err;
  }

  // Enable cache automatically for production global fetch; allow explicit override in tests
  const cacheEnabled = useCache !== undefined ? Boolean(useCache) : fetchImpl === globalThis.fetch;
  const cacheKey = cacheEnabled ? `${supabaseUrl}::${sha256Hex(rawToken)}` : '';
  const currentTime = now();

  if (cacheEnabled) {
    const cached = verifiedTokenCache.get(cacheKey);
    if (cached) {
      if (currentTime < cached.expiresAt) {
        verifiedTokenCache.delete(cacheKey);
        verifiedTokenCache.set(cacheKey, cached);
        return { ...cached.claims };
      }
      verifiedTokenCache.delete(cacheKey);
    }
  }

  const response = await fetchWithTimeout(
    `${supabaseUrl}/auth/v1/user`,
    {
      method: 'GET',
      timeoutMs: DEFAULT_TIMEOUTS.fetchMs,
      signal,
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${rawToken}`,
        Accept: 'application/json'
      }
    },
    fetchImpl
  );

  if (!response.ok) {
    const err = new Error('انتهت صلاحية جلسة الدخول أو أنها غير صالحة.');
    err.status = 401;
    throw err;
  }

  const user = await response.json();
  if (!user || typeof user.id !== 'string' || !user.id.trim()) {
    const err = new Error('تعذر التحقق من هوية المستخدم.');
    err.status = 401;
    throw err;
  }

  const claims = {
    uid: user.id,
    id: user.id,
    email: user.email || null,
    provider: user.app_metadata?.provider || (user.is_anonymous ? 'anonymous' : null),
    isAnonymous: Boolean(user.is_anonymous),
    appAccountType: user.app_metadata?.account_type || null,
    // Never trust client-editable user_metadata.account_type for server authorization
    accountType: user.app_metadata?.account_type || null
  };

  if (cacheEnabled) {
    const expMs = parseJwtExpiryMs(rawToken);
    const maxExpiresAt = currentTime + MAX_VERIFIED_TOKEN_CACHE_TTL_MS;
    const expiresAt = expMs !== null ? Math.min(maxExpiresAt, expMs) : maxExpiresAt;
    if (expiresAt > currentTime) {
      if (verifiedTokenCache.size >= MAX_VERIFIED_TOKEN_CACHE_ENTRIES) {
        for (const [k, entry] of verifiedTokenCache) {
          if (currentTime >= entry.expiresAt) verifiedTokenCache.delete(k);
        }
        while (verifiedTokenCache.size >= MAX_VERIFIED_TOKEN_CACHE_ENTRIES) {
          const oldestKey = verifiedTokenCache.keys().next().value;
          if (oldestKey === undefined) break;
          verifiedTokenCache.delete(oldestKey);
        }
      }
      verifiedTokenCache.set(cacheKey, { claims, expiresAt });
    }
  }

  return { ...claims };
}

/**
 * Checks whether a verified user ID exists in public.buyer_profiles using the
 * server-only SUPABASE_SECRET_KEY so buyers who signed up via OAuth cannot
 * bypass seller-only server routes by modifying user_metadata.
 */
export async function isBuyerProfileMember(
  uid,
  { env = process.env, fetchImpl = globalThis.fetch, signal = undefined } = {}
) {
  const safeUid = String(uid || '').trim();
  const secretKey = String(env.SUPABASE_SECRET_KEY || '').trim();
  if (!safeUid || !secretKey || typeof fetchImpl !== 'function') {
    return false;
  }
  const { supabaseUrl } = resolvePublicSupabaseEnv(env);
  if (!supabaseUrl) return false;

  const url = `${supabaseUrl}/rest/v1/buyer_profiles?select=id&id=eq.${encodeURIComponent(safeUid)}&limit=1`;
  try {
    const response = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        timeoutMs: DEFAULT_TIMEOUTS.fetchMs,
        signal,
        headers: {
          apikey: secretKey,
          Authorization: `Bearer ${secretKey}`,
          Accept: 'application/json'
        }
      },
      fetchImpl
    );
    if (!response.ok) return false;
    const rows = await response.json();
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}

export const SUPER_ADMIN_EMAIL = 'o.saleh.se@gmail.com';
export const LISTING_PHOTOS_BUCKET = 'listing-photos';

/**
 * Authoritatively verifies whether a verified JWT user is a platform admin
 * (either super_admin o.saleh.se@gmail.com or a row in public.admins).
 */
export async function resolveAdminAccess(
  claims,
  { env = process.env, adminClient = null } = {}
) {
  if (!claims || !claims.uid || claims.isAnonymous) {
    return { isAdmin: false, role: null, email: claims?.email || null };
  }

  const normalizedEmail = String(claims.email || '').trim().toLowerCase();
  if (normalizedEmail === SUPER_ADMIN_EMAIL) {
    return { isAdmin: true, role: 'super_admin', email: normalizedEmail };
  }

  const secretKey = String(env.SUPABASE_SECRET_KEY || '').trim();
  if (!adminClient && !secretKey) {
    return { isAdmin: false, role: null, email: normalizedEmail || null };
  }

  try {
    const client = adminClient || getSupabaseAdminClient(env);
    const { data, error } = await client
      .from('admins')
      .select('user_id, email, role')
      .eq('user_id', claims.uid)
      .maybeSingle();

    if (error || !data?.user_id) {
      return { isAdmin: false, role: null, email: normalizedEmail || null };
    }

    const role = data.role === 'super_admin' ? 'super_admin' : 'admin';
    return {
      isAdmin: true,
      role,
      email: normalizedEmail || String(data.email || '').trim().toLowerCase() || null
    };
  } catch {
    return { isAdmin: false, role: null, email: normalizedEmail || null };
  }
}

/**
 * Checks whether an email address belongs to the super_admin or an entry in public.admins.
 * Used before issuing a first-time admin OTP so non-admins can never self-register.
 */
export async function isAuthorizedAdminEmail(
  email,
  { env = process.env, adminClient = null } = {}
) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) return false;
  if (normalizedEmail === SUPER_ADMIN_EMAIL) return true;

  const secretKey = String(env.SUPABASE_SECRET_KEY || '').trim();
  if (!adminClient && !secretKey) {
    return false;
  }

  try {
    const client = adminClient || getSupabaseAdminClient(env);
    const { data, error } = await client
      .from('admins')
      .select('email')
      .eq('email', normalizedEmail)
      .maybeSingle();
    return Boolean(!error && data?.email);
  } catch {
    return false;
  }
}

/**
 * Requests a Supabase email OTP / magic link for an already-authorized administrator email.
 * Allows create_user=true safely because the caller has already verified admin allowlist membership.
 */
export async function requestSupabaseEmailOtp(
  email,
  {
    env = process.env,
    redirectTo = '',
    createUser = true,
    fetchImpl = globalThis.fetch,
    signal = undefined
  } = {}
) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const { supabaseUrl, supabasePublishableKey } = resolvePublicSupabaseEnv(env);
  if (!supabaseUrl || !supabasePublishableKey) {
    const err = new Error('Supabase configuration is incomplete on the server.');
    err.status = 500;
    throw err;
  }

  const query = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : '';
  const response = await fetchWithTimeout(
    `${supabaseUrl}/auth/v1/otp${query}`,
    {
      method: 'POST',
      timeoutMs: DEFAULT_TIMEOUTS.fetchMs,
      signal,
      headers: {
        apikey: supabasePublishableKey,
        Authorization: `Bearer ${supabasePublishableKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        email: normalizedEmail,
        create_user: Boolean(createUser),
        data: {}
      })
    },
    fetchImpl
  );

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const err = new Error(payload?.msg || payload?.error_description || payload?.message || `OTP request failed (${response.status}).`);
    err.status = response.status;
    err.code = payload?.error_code || payload?.code || '';
    throw err;
  }
  return { sent: true, email: normalizedEmail };
}

/**
 * Extracts Supabase Storage object paths inside the listing-photos bucket
 * from stored public photo URLs so admins can clean up storage on deletion.
 */
export function extractListingPhotoStoragePaths(photoUrls, bucket = LISTING_PHOTOS_BUCKET) {
  if (!Array.isArray(photoUrls) || photoUrls.length === 0) return [];
  const marker = `/storage/v1/object/public/${bucket}/`;
  const paths = [];
  for (const rawUrl of photoUrls) {
    const urlStr = String(rawUrl || '').trim();
    if (!urlStr) continue;
    if (/(^|[\\/])\.\.([\\/]|$)/i.test(urlStr) || /%2e%2e/i.test(urlStr)) continue;
    try {
      const parsed = new URL(urlStr);
      const idx = parsed.pathname.indexOf(marker);
      if (idx === -1) continue;
      const relativePath = decodeURIComponent(parsed.pathname.slice(idx + marker.length)).replace(/^\/+/, '');
      if (relativePath && !relativePath.includes('..')) {
        paths.push(relativePath);
      }
    } catch {
      // Ignore non-URL or external image links
    }
  }
  return [...new Set(paths)];
}

/**
 * Writes an audit entry to public.admin_audit_logs using the admin client.
 * Fails silently with structured server log if audit table isn't migrated yet.
 */
export async function writeAdminAuditLog(
  adminClient,
  { adminId, adminEmail, action, targetType, targetId, details = {} },
  { logger = console } = {}
) {
  if (!adminClient || !action || !targetType || !targetId) return false;
  try {
    const { error } = await adminClient.from('admin_audit_logs').insert({
      admin_id: adminId || null,
      admin_email: String(adminEmail || '').trim().toLowerCase(),
      action: String(action).trim().slice(0, 100),
      target_type: String(targetType).trim().slice(0, 60),
      target_id: String(targetId).trim().slice(0, 120),
      details: details && typeof details === 'object' ? details : {}
    });
    if (error) {
      logger?.warn?.(JSON.stringify({
        level: 'warn',
        event: 'admin_audit_log_write_failed',
        action,
        code: error.code || null,
        message: error.message || 'Unknown error'
      }));
      return false;
    }
    return true;
  } catch (err) {
    logger?.warn?.(JSON.stringify({
      level: 'warn',
      event: 'admin_audit_log_write_exception',
      action,
      message: err?.message || String(err)
    }));
    return false;
  }
}

