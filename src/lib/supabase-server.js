// Server-only Supabase admin client utility.
// Reads SUPABASE_SECRET_KEY (sb_secret_...) exclusively from process.env.
// NEVER serve this file to browsers or expose SUPABASE_SECRET_KEY in public configs.

import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { DEFAULT_TIMEOUTS, fetchWithTimeout } from '../../network-guards.js';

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
