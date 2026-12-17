// Centralized browser-safe Supabase client utility.
// Uses ONLY the public Supabase URL and Publishable Key (sb_publishable_...).
// NEVER import or reference SUPABASE_SECRET_KEY in this file.

import { apiUrl } from '../../api-client.js';

const DEFAULT_SUPABASE_URL = 'https://bnmkyitgqwlmndhjxncp.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_pwahq-30rcDEQsKO2NP0oA_xAuF7ZnF';
export const LISTING_PHOTOS_BUCKET = 'listing-photos';

const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

let cachedConfig = null;
let supabaseSingleton = null;
let vendorLoadPromise = null;

function readEnvPublicConfig() {
  const procEnv = typeof process !== 'undefined' && process?.env ? process.env : {};
  const globalCfg = typeof globalThis !== 'undefined' ? (globalThis.__SUPABASE_CONFIG__ || {}) : {};
  const url = String(
    globalCfg.supabaseUrl ||
    procEnv.SUPABASE_URL ||
    procEnv.VITE_SUPABASE_URL ||
    procEnv.NEXT_PUBLIC_SUPABASE_URL ||
    DEFAULT_SUPABASE_URL
  ).trim().replace(/\/+$/, '');
  const publishableKey = String(
    globalCfg.supabasePublishableKey ||
    procEnv.SUPABASE_PUBLISHABLE_KEY ||
    procEnv.VITE_SUPABASE_PUBLISHABLE_KEY ||
    procEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    DEFAULT_SUPABASE_PUBLISHABLE_KEY
  ).trim();
  return { url, publishableKey };
}

async function resolvePublicSupabaseConfig() {
  if (cachedConfig) return cachedConfig;

  const fallback = readEnvPublicConfig();
  if (!isBrowser || typeof fetch !== 'function') {
    cachedConfig = fallback;
    return cachedConfig;
  }

  // Prefer server-injected runtime env config from /api/config/public when available
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(apiUrl('/api/config/public'), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    if (res.ok) {
      const data = await res.json();
      const url = typeof data?.supabaseUrl === 'string' && data.supabaseUrl.trim()
        ? data.supabaseUrl.trim().replace(/\/+$/, '')
        : fallback.url;
      const publishableKey = typeof data?.supabasePublishableKey === 'string' && data.supabasePublishableKey.trim()
        ? data.supabasePublishableKey.trim()
        : fallback.publishableKey;
      cachedConfig = { url, publishableKey };
      return cachedConfig;
    }
  } catch {
    // Graceful fallback for static hosts or offline mode
  } finally {
    clearTimeout(timerId);
  }

  cachedConfig = fallback;
  return cachedConfig;
}

const FALLBACK_SUPABASE_UMD_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js';
const FALLBACK_SUPABASE_UMD_INTEGRITY = 'sha384-A97u3Qnt9GZHURO9YJZRe7VQgGUeFzcv6I1oIGnUTxQrCxnpQMwR0/G8F2zt9abZ';

const VENDOR_SCRIPT_TIMEOUT_MS = 8000;

function loadScript(src, { integrity = '', crossOrigin = '' } = {}) {
  return new Promise((resolve, reject) => {
    // A hung vendor request must reject (so the CDN fallback / callers'
    // error handling can run) instead of blocking every module that
    // imports supabase-client.js forever.
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`Timed out loading ${src}`));
    }, VENDOR_SCRIPT_TIMEOUT_MS);
    const done = fn => value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const ok = done(resolve);
    const fail = done(reject);
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (globalThis.supabase?.createClient) {
        ok();
        return;
      }
      existing.addEventListener('load', () => ok(), { once: true });
      existing.addEventListener('error', () => fail(new Error(`Failed to load ${src}`)), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    if (integrity) {
      script.integrity = integrity;
      script.crossOrigin = crossOrigin || 'anonymous';
    } else if (crossOrigin) {
      script.crossOrigin = crossOrigin;
    }
    script.onload = () => ok();
    script.onerror = () => fail(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
}

async function resolveCreateClient() {
  if (typeof globalThis.supabase?.createClient === 'function') {
    return globalThis.supabase.createClient;
  }
  if (!isBrowser) {
    const pkg = await import('@supabase/supabase-js');
    return pkg.createClient;
  }
  if (!vendorLoadPromise) {
    vendorLoadPromise = (async () => {
      try {
        await loadScript('/vendor/supabase.js');
      } catch {
        // Fallback CDN pinned to exact version + SRI when deployed on static hosting without /vendor/supabase.js
        await loadScript(FALLBACK_SUPABASE_UMD_URL, {
          integrity: FALLBACK_SUPABASE_UMD_INTEGRITY,
          crossOrigin: 'anonymous'
        });
      }
      if (typeof globalThis.supabase?.createClient !== 'function') {
        throw new Error('تعذر تحميل مكتبة Supabase في المتصفح.');
      }
      return globalThis.supabase.createClient;
    })();
  }
  return vendorLoadPromise;
}

export const supabaseConfig = await resolvePublicSupabaseConfig();

export async function getSupabaseClient() {
  if (supabaseSingleton) return supabaseSingleton;
  const createClient = await resolveCreateClient();
  supabaseSingleton = createClient(supabaseConfig.url, supabaseConfig.publishableKey, {
    auth: {
      persistSession: isBrowser,
      autoRefreshToken: isBrowser,
      detectSessionInUrl: isBrowser,
      storageKey: 'souq_alasli_supabase_auth'
    }
  });
  return supabaseSingleton;
}

export const supabase = await getSupabaseClient();
export default supabase;
