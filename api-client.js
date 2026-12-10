// Central API base URL resolution for web + Capacitor native (Android/iOS).
//
// On the web the app is served by the Node.js/Express backend itself, so
// relative paths such as `/api/orders/request` are correct and are returned
// unchanged. Inside Capacitor the WebView origin is `capacitor://localhost`
// (iOS) or `https://localhost` (Android), where relative `/api/...` calls
// would hit the local static server and fail — so API requests are pointed
// at the deployed HTTPS backend instead.
//
// Resolution order for the native API base URL:
//   1. explicit `configured` option passed to the helpers
//   2. `window.__SOUQ_API_BASE_URL__` / `window.__API_BASE_URL__` globals
//   3. `localStorage["souq_alasli_api_base_url"]` developer override
//   4. DEFAULT_MOBILE_API_BASE_URL (rewritten by `npm run build:mobile`
//      from MOBILE_API_BASE_URL / API_BASE_URL / APP_URL at build time)
//
// This module is dependency-free and safe to import from Node.js tests:
// every browser/global access is guarded.

export const DEFAULT_MOBILE_API_BASE_URL = 'https://souqalasli.com';

export const API_BASE_URL_STORAGE_KEY = 'souq_alasli_api_base_url';

export function normalizeApiBaseUrl(value) {
  const raw = String(value ?? '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return raw;
  } catch {
    return '';
  }
}

function defaultGlobalObject() {
  return typeof window !== 'undefined' ? window : globalThis;
}

export function isNativeCapacitorPlatform(globalObj = defaultGlobalObject()) {
  try {
    const target = globalObj || defaultGlobalObject();
    if (typeof window !== 'undefined' && target === window) {
      return Boolean(window.Capacitor?.isNativePlatform?.());
    }
    return Boolean(target?.Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

function readStoredApiBaseUrl(globalObj) {
  try {
    const target = globalObj || defaultGlobalObject();
    const storage = target?.localStorage;
    if (storage && typeof storage.getItem === 'function') {
      return normalizeApiBaseUrl(storage.getItem(API_BASE_URL_STORAGE_KEY));
    }
  } catch {
    // Ignore unavailable storage (private browsing, Node, placeholder objects)
  }
  return '';
}

export function resolveApiBaseUrl({ configured = '', globalObj = defaultGlobalObject(), isNative = undefined } = {}) {
  const explicit = normalizeApiBaseUrl(configured);
  if (explicit) return explicit;

  const target = globalObj || defaultGlobalObject();
  const globalValue = normalizeApiBaseUrl(
    target?.__SOUQ_API_BASE_URL__ || target?.__API_BASE_URL__ || ''
  );
  if (globalValue) return globalValue;

  const stored = readStoredApiBaseUrl(target);
  if (stored) return stored;

  const native = typeof isNative === 'boolean' ? isNative : isNativeCapacitorPlatform(target);
  return native ? DEFAULT_MOBILE_API_BASE_URL : '';
}

export const API_BASE_URL = resolveApiBaseUrl();

export function getApiBaseUrl(options) {
  return resolveApiBaseUrl(options);
}

export function apiUrl(path, options = {}) {
  const rawPath = String(path ?? '');
  if (!rawPath) return rawPath;
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(rawPath)) return rawPath;
  if (/^[a-z][a-z0-9+.-]*:/i.test(rawPath)) return rawPath;
  if (!rawPath.startsWith('/')) return rawPath;

  const base = resolveApiBaseUrl(options).replace(/\/+$/, '');
  return base ? `${base}${rawPath}` : rawPath;
}

export async function apiFetch(input, init, options = {}) {
  let url = input;
  if (typeof input === 'string') {
    url = apiUrl(input, options);
  } else if (input && typeof input === 'object' && typeof input.url === 'string') {
    try {
      const base = resolveApiBaseUrl(options).replace(/\/+$/, '');
      if (base) {
        const parsed = new URL(input.url);
        const isLocalOrigin =
          parsed.hostname === 'localhost' ||
          parsed.protocol === 'capacitor:' ||
          parsed.origin === globalThis.location?.origin;
        if (isLocalOrigin) {
          url = new Request(`${base}${parsed.pathname}${parsed.search}${parsed.hash}`, input);
        }
      }
    } catch {
      url = input;
    }
  }
  return globalThis.fetch(url, init);
}
