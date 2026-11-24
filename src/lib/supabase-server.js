// Server-only Supabase admin client utility.
// Reads SUPABASE_SECRET_KEY (sb_secret_...) exclusively from process.env.
// NEVER serve this file to browsers or expose SUPABASE_SECRET_KEY in public configs.

import { createClient } from '@supabase/supabase-js';
import { DEFAULT_TIMEOUTS, fetchWithTimeout } from '../../network-guards.js';

export const DEFAULT_SUPABASE_URL = 'https://bnmkyitgqwlmndhjxncp.supabase.co';
export const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_pwahq-30rcDEQsKO2NP0oA_xAuF7ZnF';

let cachedAdminClient = null;
let cachedAdminKeyFingerprint = '';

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

  const fingerprint = `${supabaseUrl}::${secretKey.length}`;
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
 */
export async function verifySupabaseAccessToken(
  token,
  {
    env = process.env,
    fetchImpl = globalThis.fetch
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

  const response = await fetchWithTimeout(
    `${supabaseUrl}/auth/v1/user`,
    {
      method: 'GET',
      timeoutMs: DEFAULT_TIMEOUTS.fetchMs,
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

  return {
    uid: user.id,
    id: user.id,
    email: user.email || null,
    provider: user.app_metadata?.provider || (user.is_anonymous ? 'anonymous' : null),
    isAnonymous: Boolean(user.is_anonymous),
    accountType: user.user_metadata?.account_type || null
  };
}
