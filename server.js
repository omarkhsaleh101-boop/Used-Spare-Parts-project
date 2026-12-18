import express from 'express';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  DEFAULT_RATE_LIMITS,
  MAX_IMAGE_DATA_URL_LENGTH,
  MAX_IMAGE_FILE_BYTES,
  MAX_JSON_BODY_SIZE,
  MAX_XLSX_FILE_BYTES,
  createClientRateLimiter
} from './limits-and-guards.js';
import { sanitizeImageUrl } from './html-utils.js';
import { DEFAULT_CONNECTION_LIMITS, DEFAULT_TIMEOUTS } from './network-guards.js';
import {
  buildPublicMediaConfig,
  buildSafeObjectKey,
  buildSafeOrderProofObjectKey,
  createS3PresignedPutUrl,
  resolveMediaStorageConfig,
  verifySupabaseAccessToken
} from './stateless-media.js';
import {
  LISTING_PHOTOS_BUCKET,
  SUPER_ADMIN_EMAIL,
  extractListingPhotoStoragePaths,
  getSupabaseAdminClient,
  isAuthorizedAdminEmail,
  isBuyerProfileMember,
  requestSupabaseEmailOtp,
  resolveAdminAccess,
  resolvePublicSupabaseEnv,
  writeAdminAuditLog
} from './src/lib/supabase-server.js';
import { buildCustomRequestPayload } from './custom-requests.js';
import { createErrorMonitor } from './error-monitoring.js';
import { createUpstashRateLimitStore, resolveUpstashRateLimitConfig } from './rate-limit-store.js';
import { ADMIN_MAX_BULK_ITEMS, validateAdminListingDraft } from './admin-helpers.js';
import {
  computeModerationHints,
  isPendingSeller,
  planListingTransition,
  planSellerTransition,
  validateModerationDecision
} from './moderation-queue.js';
import { isValidPartPlaceholderSlug, renderPartPlaceholderSvg } from './src/lib/part-placeholder-svgs.js';
import {
  MAX_MODERATION_NOTE_LENGTH,
  computeRatingSummary,
  filterPublicSellerReviews,
  isOrderEligibleForRating,
  validateCustomerReviewText,
  validateRatingScore,
  validateSellerToBuyerRatingPayload
} from './src/lib/ratings.js';
import { deriveSellerVehiclesFromListings } from './src/lib/seller-specialties.js';
import {
  LEGACY_CATEGORY_TO_CANONICAL,
  PRODUCT_CATEGORIES,
  isConsumablePart,
  isListingEngineCCSensitive
} from './product-categories.js';
import {
  DEFAULT_WARRANTY_DAYS,
  formatWarrantyLabel,
  normalizeCategoryWarrantyMap,
  normalizeSellerWarrantyPolicy,
  normalizeWarrantyDays,
  resolveSellerWarrantyDaysForCategory,
  validateWarrantyDays
} from './src/lib/warranty-policy.js';
import { parsePartCondition } from './src/lib/part-condition.js';
import {
  buildSellerImportTemplateWorkbook,
  parseImportWorkbookBuffer
} from './src/lib/import-workbook.js';
import {
  ALLOWED_SCAN_MIME_TYPES,
  MAX_SCAN_IMAGE_BYTES,
  SCAN_MODES,
  postProcessInventoryScanResult,
  postProcessSalesOrderScanResult
} from './src/lib/handwritten-sheet-scanner.js';
import { scanHandwrittenSheetWithGemini } from './src/lib/gemini-handwritten-server.js';
import { validateBatchPhotoImages } from './src/lib/gemini-batch-photos-server.js';
import { analyzePartPhoto } from './src/lib/gemini-photo-prefill-server.js';
import { normalizePhotoResponseMinutes } from './src/lib/photo-response-badge.js';
import {
  buildSellerGeocodeQueries,
  GMP_ATTRIBUTION_ID,
  GMP_GEOCODE_CACHE_MAX_ENTRIES,
  GMP_GEOCODE_CACHE_TTL_MS,
  parseGoogleGeocodeResponse
} from './src/lib/seller-location-map.js';
import { generateOrderNumber } from './order-number.js';
import {
  computeMonthlySellerRoi,
  extractVerifiedPhoneFromBuyerEmail,
  isValidUuid,
  normalizeEgyptianPhone,
  normalizeShippingStatus,
  phonesMatch,
  resolveGovernorate,
  validateGuestOrderPayload,
  validateLeadPayload,
  validateShippingUpdatePayload
} from './src/lib/order-leads-shipping.js';
import {
  ALLOWED_VIDEO_MIME_TYPES,
  MAX_INSPECTION_PHOTOS,
  MAX_INSPECTION_VIDEO_BYTES,
  MAX_LISTING_PHOTOS,
  buildBuyerProofWhatsAppShareUrl,
  buildSellerQuoteWhatsAppShareUrl,
  buildWorkerWhatsAppShareUrl,
  evaluateCaptureSubmissionGuard,
  formatSellerQuoteWhatsAppMessage,
  isSimilarSellerListing,
  mergeListingPhotoUrls,
  normalizePackageSize,
  normalizeVisualStatus,
  sanitizeInspectionMediaUrl,
  sanitizeInspectionPhotoList,
  validateBuyerProofDecisionPayload,
  validateInspectionSubmissionPayload
} from './src/lib/order-visual-proof.js';
import {
  PROOF_TOKEN_PURPOSES,
  signOrderCapabilityToken,
  verifyOrderCapabilityToken
} from './src/lib/order-proof-tokens.js';
import { normalizeEngineCC } from './src/data/engineDisplacements.js';
import { isTradeAccount, resolveListingPrice, summarizeListingViews } from './src/lib/workshop-trade.js';
import { readFile } from 'node:fs/promises';
import {
  SITEMAP_LISTING_CAP,
  SITEMAP_SELLER_CAP,
  buildFallbackSeo,
  buildListingCollectionSeo,
  buildListingSeo,
  buildSellerSeo,
  buildSitemapXml,
  injectSeoMeta,
  isPublicListingRow,
  isPublicSellerRow,
  isSeoUuid,
  resolveSeoOrigin
} from './src/lib/seo-meta.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const COMPRESSION_OPTIONS = Object.freeze({
  threshold: 1024,
  level: 6,
  brotliQuality: 4
});

export function resolvePort(env = process.env) {
  if (env.APP_PORT) {
    return Number(env.APP_PORT);
  }
  if (env.PORT && env.NGINX_PORT && String(env.PORT) === String(env.NGINX_PORT)) {
    return Number(env.DEFAULT_APP_PORT || 3000);
  }
  return Number(env.PORT || env.DEFAULT_APP_PORT || 3000);
}

export function resolveCacheControl(reqPath = '/') {
  const rawPath = String(reqPath || '/');
  const cleanPath = rawPath.split('?')[0];
  // Explicitly versioned assets (?v=...) never change under that URL.
  if (/[?&]v=[^&]+/.test(rawPath) && /\.(js|mjs|css|png|svg|jpe?g|webp|ico|json)$/i.test(cleanPath)) {
    return 'public, max-age=31536000, immutable';
  }
  if (cleanPath === '/seller-app-icon.png' || cleanPath === '/seller-app-icon.svg') {
    return 'public, max-age=31536000, immutable';
  }
  if (
    cleanPath === '/sw.js' ||
    cleanPath === '/supabase-client.js' ||
    cleanPath === '/admin-dashboard.js' ||
    cleanPath === '/admin-helpers.js' ||
    cleanPath === '/moderation-queue.js' ||
    cleanPath === '/order-date.js' ||
    cleanPath === '/product-detail-helpers.js' ||
    cleanPath === '/parts-search-ui.js' ||
    cleanPath === '/home-trusted-sellers.js' ||
    cleanPath === '/home-available-parts.js' ||
    cleanPath === '/csv-import.js' ||
    cleanPath === '/limits-and-guards.js' ||
    cleanPath === '/src/lib/nested-vehicle-search.js' ||
    cleanPath === '/src/lib/supply-moderation.js' ||
    cleanPath === '/src/lib/seller-onboarding-checklist.js' ||
    cleanPath === '/src/lib/seller-first-steps.js' ||
    cleanPath === '/src/lib/creation-wizard.js' ||
    cleanPath === '/src/lib/photo-prefill.js' ||
    cleanPath === '/src/lib/saved-car.js' ||
    cleanPath === '/src/lib/saved-car-ui.js' ||
    cleanPath === '/src/lib/image-compress.js' ||
    cleanPath === '/src/lib/bulk-photo-listing.js' ||
    cleanPath === '/src/lib/optional-price.js' ||
    cleanPath === '/src/lib/visual-diagrams.js' ||
    cleanPath === '/src/data/visualDiagrams.js' ||
    cleanPath === '/src/data/engineDisplacements.js' ||
    cleanPath === '/src/lib/product-card.js' ||
    cleanPath === '/src/lib/listing-data.js' ||
    cleanPath === '/src/lib/listing-query.js' ||
    cleanPath === '/src/lib/listing-library.js' ||
    cleanPath === '/src/lib/listing-top-filters.js' ||
    cleanPath === '/src/lib/part-placeholders.js' ||
    cleanPath === '/src/lib/dummy-catalog.js' ||
    cleanPath === '/src/lib/handwritten-sheet-scanner.js' ||
    cleanPath === '/src/lib/order-leads-shipping.js' ||
    cleanPath === '/src/lib/order-visual-proof.js' ||
    cleanPath === '/src/lib/quick-import-presets.js' ||
    cleanPath === '/handwritten-sheet-ui.js' ||
    cleanPath === '/visual-finder-ui.js' ||
    cleanPath === '/seller-locale.js' ||
    cleanPath === '/app.css' ||
    cleanPath === '/product-categories.js' ||
    cleanPath.startsWith('/diagrams/')
  ) {
    return 'no-cache';
  }
  if (/\.(png|svg|jpe?g|webp|ico)$/i.test(cleanPath)) {
    return 'public, max-age=604800, stale-while-revalidate=86400';
  }
  if (
    cleanPath === '/locales/en.json' ||
    cleanPath === '/src/data/egypt-vehicles.json' ||
    /\.(webmanifest|csv|css)$/i.test(cleanPath)
  ) {
    return 'public, max-age=3600, stale-while-revalidate=86400';
  }
  if (/\.(js|mjs)$/i.test(cleanPath)) {
    return 'public, max-age=300, stale-while-revalidate=3600';
  }
  if (cleanPath === '/robots.txt' || cleanPath === '/sitemap.xml') {
    return 'public, max-age=3600';
  }
  return 'public, max-age=0, must-revalidate';
}

function isPrivateAiStudioDevOrigin(urlValue) {
  try {
    const host = new URL(String(urlValue || '').trim()).hostname.toLowerCase();
    return host.startsWith('ais-dev-') && host.endsWith('.run.app');
  } catch {
    return false;
  }
}

export function resolveSiteOrigin(req, env = process.env) {
  for (const publicCandidate of [env?.PUBLIC_APP_URL, env?.SHARED_APP_URL]) {
    const trimmed = typeof publicCandidate === 'string' ? publicCandidate.trim().replace(/\/+$/, '') : '';
    if (/^https?:\/\/[^/\s]+$/i.test(trimmed)) {
      return trimmed;
    }
  }

  const configured = typeof env?.APP_URL === 'string' ? env.APP_URL.trim().replace(/\/+$/, '') : '';
  const hasValidConfigured = /^https?:\/\/[^/\s]+$/i.test(configured);

  if (hasValidConfigured && !isPrivateAiStudioDevOrigin(configured)) {
    return configured;
  }

  const originHeader = String(req?.headers?.origin || '').trim().replace(/\/+$/, '');
  if (
    /^https?:\/\/[^/\s]+$/i.test(originHeader) &&
    !isPrivateAiStudioDevOrigin(originHeader) &&
    isAllowedRequestOrigin(req, env)
  ) {
    return originHeader;
  }

  if (hasValidConfigured) {
    return configured;
  }

  const host = (req && typeof req.get === 'function' ? req.get('host') : '') || 'localhost:3000';
  const proto = (req && req.protocol) || 'https';
  return `${proto}://${host}`;
}

export const CAPACITOR_ALLOWED_ORIGINS = Object.freeze([
  'capacitor://localhost',
  'http://localhost',
  'https://localhost'
]);

export function isCapacitorOrigin(originHeader) {
  try {
    const parsed = new URL(String(originHeader || '').trim());
    if (!parsed.hostname || parsed.hostname.toLowerCase() !== 'localhost') return false;
    if (parsed.protocol === 'capacitor:') return true;
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return true;
    return false;
  } catch {
    return false;
  }
}

export function resolveMobileApiBaseUrl(env = process.env) {
  const raw = String(env?.MOBILE_API_BASE_URL || env?.API_BASE_URL || env?.APP_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? raw : '';
  } catch {
    return '';
  }
}

/**
 * Validates the request Origin header against an explicit ALLOWED_ORIGINS allowlist
 * (when configured) or strictly against req.headers.host / env.APP_URL — never trusting
 * client-spoofable X-Forwarded-Host headers.
 * Capacitor native WebView origins (`capacitor://localhost` on iOS,
 * `https://localhost` on Android, plus `http://localhost` for local tooling)
 * are always allowed so the mobile app can call this deployed backend.
 */
export function isAllowedRequestOrigin(req, env = process.env) {
  const originHeader = String(req?.headers?.origin || '').trim();
  if (originHeader && isCapacitorOrigin(originHeader)) {
    return true;
  }
  const configuredList = String(env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map(item => item.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean);

  if (configuredList.length > 0) {
    if (!originHeader) return false;
    try {
      const normalizedOrigin = new URL(originHeader).origin.toLowerCase();
      return configuredList.includes(normalizedOrigin);
    } catch {
      return false;
    }
  }

  if (!originHeader) {
    return true;
  }

  let parsedOrigin;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }

  const originHost = parsedOrigin.host.toLowerCase();
  const requestHost = String(req?.headers?.host || '').split(',')[0].trim().toLowerCase();
  if (requestHost && originHost === requestHost) {
    return true;
  }

  for (const candidateUrl of [env?.APP_URL, env?.SHARED_APP_URL, env?.PUBLIC_APP_URL]) {
    const trimmedUrl = typeof candidateUrl === 'string' ? candidateUrl.trim() : '';
    if (!trimmedUrl) continue;
    try {
      if (parsedOrigin.origin.toLowerCase() === new URL(trimmedUrl).origin.toLowerCase()) {
        return true;
      }
    } catch {
      // ignore invalid URL env value
    }
  }

  // Modern browsers send the forbidden header "Sec-Fetch-Site: same-origin" on same-origin
  // requests even behind custom-domain reverse proxies (e.g. *.ai.studio -> Cloud Run) where
  // the upstream Host header differs from the public Origin. Cross-site pages cannot spoof it.
  const secFetchSite = String(req?.headers?.['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'same-origin') {
    const isSafeScheme =
      parsedOrigin.protocol === 'https:' ||
      (parsedOrigin.protocol === 'http:' &&
        (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1'));
    if (isSafeScheme) {
      const refererHeader = String(req?.headers?.referer || '').trim();
      if (!refererHeader) {
        return true;
      }
      try {
        if (new URL(refererHeader).origin.toLowerCase() === parsedOrigin.origin.toLowerCase()) {
          return true;
        }
      } catch {
        return false;
      }
    }
  }

  return false;
}

const PRIVATE_PAGE_DIRS = new Set([
  'admin',
  'login',
  'account_access',
  'buyer_account',
  'seller_account',
  'seller_dashboard',
  'seller_product_creation',
  'seller_product_import',
  'seller_bulk_photo',
  'order_capture',
  'order_proof'
]);

const CANONICAL_DIR_ROUTES = Object.freeze({
  home_page: '/',
  listing_page: '/listing_page',
  product_info_page: '/product_info_page',
  sellers_page: '/sellers',
  seller_profile: '/seller_profile',
  visual_finder: '/explorer'
});

function renderNotFoundHtml() {
  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="robots" content="noindex, nofollow">
  <title>الصفحة غير موجودة (404) | سوق الأصلي</title>
  <link rel="stylesheet" href="/app.css">
</head>
<body class="bg-background text-on-surface antialiased min-h-screen flex items-center justify-center p-6">
  <main class="max-w-md w-full bg-surface-container-lowest border border-outline-variant rounded-2xl p-6 sm:p-8 text-center shadow-sm space-y-4">
    <p class="text-5xl font-black text-secondary font-mono tabular-nums" dir="ltr">404</p>
    <h1 class="text-xl font-extrabold text-on-surface">الصفحة المطلوبة غير موجودة</h1>
    <p class="text-sm text-on-surface-variant leading-relaxed">تعذر العثور على الرابط الذي تبحث عنه. يمكنك العودة إلى الصفحة الرئيسية أو تصفح قطع الغيار الأصلية المتاحة الآن.</p>
    <div class="flex flex-col sm:flex-row gap-3 pt-2">
      <a href="/" class="flex-1 inline-flex items-center justify-center min-h-[48px] px-4 py-3 rounded-lg bg-primary text-white text-sm font-bold hover:bg-inverse-surface transition-colors">العودة للرئيسية</a>
      <a href="/listing_page" class="flex-1 inline-flex items-center justify-center min-h-[48px] px-4 py-3 rounded-lg border border-outline-variant bg-surface-container-low text-on-surface text-sm font-bold hover:bg-surface-container-high transition-colors">تصفح قطع الغيار</a>
    </div>
  </main>
</body>
</html>`;
}

function renderOAuthCallbackHtml() {
  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8">
  <script>
(function(){
  try {
    var html = document.documentElement;
    var params = new URLSearchParams(location.search);
    var lang = params.get('lang');
    if (lang !== 'en' && lang !== 'ar') lang = localStorage.getItem('seller-app-language');
    if (lang !== 'en' && lang !== 'ar') lang = 'ar';
    html.lang = lang === 'en' ? 'en' : 'ar';
    html.dir = lang === 'en' ? 'ltr' : 'rtl';
    html.setAttribute('data-locale-boot', lang);
    if (lang === 'en') {
      var cloak = document.createElement('style');
      cloak.id = 'seller-locale-cloak';
      cloak.textContent = 'body{visibility:hidden!important}';
      document.head.appendChild(cloak);
      var start = Date.now();
      function release() {
        var el = document.getElementById('seller-locale-cloak');
        if (el) el.remove();
        if (document.body) document.body.style.visibility = '';
      }
      function poll() {
        if (html.getAttribute('data-locale-applied') || Date.now() - start >= 150) { release(); return; }
        requestAnimationFrame(poll);
      }
      requestAnimationFrame(poll);
    }
  } catch(e){}
})();
</script>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="robots" content="noindex, nofollow">
  <title>جارٍ إكمال تسجيل الدخول | سوق الأصلي</title>
  <link rel="stylesheet" href="/app.css">
</head>
<body class="bg-background text-on-surface antialiased min-h-screen flex items-center justify-center p-6">
  <main class="max-w-sm w-full bg-surface-container-lowest border border-outline-variant rounded-2xl p-6 text-center shadow-sm space-y-3">
    <span class="inline-block h-8 w-8 animate-spin rounded-full border-2 border-outline-variant border-t-primary" aria-hidden="true"></span>
    <h1 class="text-base font-extrabold text-on-surface">جارٍ إكمال تسجيل الدخول...</h1>
    <p class="text-xs text-on-surface-variant">ستُغلق هذه النافذة تلقائيًا خلال لحظات.</p>
  </main>
  <script>
    (function () {
      var hash = window.location.hash || '';
      var search = window.location.search || '';
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(
            { type: 'SUPABASE_OAUTH_CALLBACK', hash: hash, search: search },
            window.location.origin
          );
          window.close();
          return;
        }
      } catch (err) {
        // Fall through to same-origin /login navigation if opener cannot be reached
      }
      window.location.replace('/login' + search + hash);
    })();
  </script>
</body>
</html>`;
}

export function buildSecurityHeaders(env = process.env, reqPath = '/') {
  const configuredCsp = typeof env.CSP_HEADER_VALUE === 'string' ? env.CSP_HEADER_VALUE.trim() : '';
  const hasFrameAncestors = /^frame-ancestors\s+/i.test(configuredCsp);
  const isLocationFeaturePath = /^\/(sellers|sellers_page|listing_page)(\/|$)/i.test(String(reqPath || ''));
  const headers = {
    'Cache-Control': resolveCacheControl(reqPath),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Permissions-Policy': isLocationFeaturePath
      ? 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()'
      : 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()',
    'X-Permitted-Cross-Domain-Policies': 'none',
    'Content-Security-Policy': hasFrameAncestors
      ? `${configuredCsp.replace(/;?\s*$/, ';')} object-src 'none'; base-uri 'self'; form-action 'self';`
      : "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self';"
  };
  if (!hasFrameAncestors) {
    headers['X-Frame-Options'] = 'DENY';
  }
  return headers;
}

export function createCompressionMiddleware(overrides = {}) {
  const cfg = { ...COMPRESSION_OPTIONS, ...overrides };
  return compression({
    threshold: cfg.threshold,
    level: cfg.level,
    brotli: {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: cfg.brotliQuality
      }
    },
    filter: (req, res) => {
      if (req.headers['x-no-compression']) {
        return false;
      }
      return compression.filter(req, res);
    }
  });
}

export function asyncHandler(handler) {
  return function wrappedAsyncHandler(req, res, next) {
    Promise.resolve()
      .then(() => handler(req, res, next))
      .catch(next);
  };
}

export function createGlobalErrorHandler({ logger = console, errorMonitor = null } = {}) {
  return function globalErrorHandler(err, req, res, next) {
    if (!err) {
      next();
      return;
    }
    if (res.headersSent) {
      next(err);
      return;
    }

    const isObj = typeof err === 'object' && err !== null;
    if (isObj && (err.type === 'entity.too.large' || err.status === 413 || err.statusCode === 413)) {
      res.status(413).json({ error: 'حجم الطلب يتجاوز الحد الأقصى المسموح به (1 ميجابايت).' });
      return;
    }
    if (isObj && err instanceof SyntaxError && (err.status === 400 || err.statusCode === 400) && 'body' in err) {
      res.status(400).json({ error: 'تنسيق بيانات JSON غير صالح.' });
      return;
    }
    if (isObj && err instanceof URIError) {
      res.status(400).json({ error: 'عنوان الطلب غير صالح.' });
      return;
    }
    if (isObj && err.code === 'ENOENT') {
      res.status(404).json({ error: 'المورد المطلوب غير موجود.' });
      return;
    }

    const rawStatus = isObj ? Number(err.status || err.statusCode) : NaN;
    const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;

    if (status >= 500) {
      const timestamp = new Date().toISOString();
      const requestId = req?.requestId || null;
      const userId = req?.userId || null;
      const stack = isObj && typeof err.stack === 'string' ? err.stack.slice(0, 2000) : undefined;
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'http_unhandled_error',
        timestamp,
        requestId,
        userId,
        method: req?.method || 'UNKNOWN',
        path: req?.originalUrl || req?.path || '/',
        status,
        message: isObj && typeof err.message === 'string' ? err.message : String(err),
        ...(stack ? { stack } : {})
      }));
      // Dispatch to error monitoring asynchronously so response latency is unaffected
      errorMonitor?.captureException?.(err, {
        source: 'server',
        event: 'http_unhandled_error',
        method: req?.method || 'UNKNOWN',
        path: req?.originalUrl || req?.path || '/',
        status,
        extra: { requestId, userId }
      });
    }

    const safeMessage = status === 400
      ? 'الطلب غير صالح.'
      : status === 404
        ? 'المورد المطلوب غير موجود.'
        : 'حدث خطأ غير متوقع في الخادم.';

    res.status(status).json({ error: safeMessage });
  };
}

export function registerProcessErrorHandlers({
  processObj = process,
  server = null,
  logger = console,
  errorMonitor = null,
  shutdownTimeoutMs = 10_000,
  exitOnUncaughtException = true
} = {}) {
  let shuttingDown = false;

  const gracefulShutdown = (signal, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger?.warn?.(JSON.stringify({ level: 'warn', event: 'graceful_shutdown', signal, exitCode }));
    if (server && typeof server.close === 'function') {
      const forceTimer = setTimeout(() => {
        processObj?.exit?.(1);
      }, shutdownTimeoutMs);
      forceTimer.unref?.();
      server.close(() => {
        clearTimeout(forceTimer);
        processObj?.exit?.(exitCode);
      });
    } else {
      processObj?.exit?.(exitCode);
    }
  };

  const onUnhandledRejection = (reason) => {
    logger?.error?.(JSON.stringify({
      level: 'error',
      event: 'unhandledRejection',
      message: reason instanceof Error ? reason.message : String(reason)
    }));
    errorMonitor?.captureException?.(reason, { source: 'process', event: 'unhandledRejection' });
  };

  const onUncaughtException = (error) => {
    logger?.error?.(JSON.stringify({
      level: 'error',
      event: 'uncaughtException',
      message: error instanceof Error ? error.message : String(error)
    }));
    errorMonitor?.captureException?.(error, { source: 'process', event: 'uncaughtException' });
    if (exitOnUncaughtException) {
      gracefulShutdown('uncaughtException', 1);
    }
  };

  const onSigTerm = () => gracefulShutdown('SIGTERM', 0);
  const onSigInt = () => gracefulShutdown('SIGINT', 0);

  processObj.on('unhandledRejection', onUnhandledRejection);
  processObj.on('uncaughtException', onUncaughtException);
  processObj.on('SIGTERM', onSigTerm);
  processObj.on('SIGINT', onSigInt);

  return function unregisterProcessErrorHandlers() {
    processObj.off?.('unhandledRejection', onUnhandledRejection);
    processObj.off?.('uncaughtException', onUncaughtException);
    processObj.off?.('SIGTERM', onSigTerm);
    processObj.off?.('SIGINT', onSigInt);
  };
}

export function configureServerTimeouts(server, overrides = {}) {
  const keepAliveTimeout = Number(overrides.keepAliveTimeout ?? DEFAULT_TIMEOUTS.serverKeepAliveMs);
  const requestedHeadersTimeout = Number(overrides.headersTimeout ?? DEFAULT_TIMEOUTS.serverHeadersMs);
  const headersTimeout = Math.max(requestedHeadersTimeout, keepAliveTimeout + 1_000);
  const requestTimeout = Number(overrides.requestTimeout ?? DEFAULT_TIMEOUTS.serverRequestMs);
  const maxConnections = Number(overrides.maxConnections ?? DEFAULT_CONNECTION_LIMITS.serverMaxConnections);

  server.keepAliveTimeout = keepAliveTimeout;
  server.headersTimeout = headersTimeout;
  server.requestTimeout = requestTimeout;
  server.maxConnections = maxConnections;
  return server;
}

export function createRequestTimeoutMiddleware(timeoutMs = DEFAULT_TIMEOUTS.serverRequestMs) {
  const effectiveMs = Number(timeoutMs);
  return function requestTimeoutMiddleware(req, res, next) {
    const controller = new AbortController();
    req.abortSignal = controller.signal;
    req.timedOut = false;

    if (!Number.isFinite(effectiveMs) || effectiveMs <= 0) {
      res.once('close', () => {
        if (!res.writableEnded && !controller.signal.aborted) {
          controller.abort(new Error('Client disconnected'));
        }
      });
      next();
      return;
    }

    const isVisionRoute = req.path === '/api/scan-handwritten-sheet' || req.path === '/api/seller/analyze-photo' || req.path === '/api/custom-requests/analyze-photo';
    const routeTimeoutMs = isVisionRoute && effectiveMs >= DEFAULT_TIMEOUTS.serverRequestMs
      ? Math.max(effectiveMs, 60_000)
      : effectiveMs;

    let finished = false;
    const timer = setTimeout(() => {
      if (finished || res.headersSent || res.writableEnded) return;
      finished = true;
      req.timedOut = true;
      if (!controller.signal.aborted) {
        controller.abort(new Error('Request timed out'));
      }
      const timeoutStatus = isVisionRoute ? 408 : 504;
      res.status(timeoutStatus).json({ error: 'انتهت مهلة معالجة الطلب. يرجى المحاولة مرة أخرى.' });
    }, routeTimeoutMs);
    timer.unref?.();

    const cleanup = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
    };

    res.once('finish', cleanup);
    res.once('close', () => {
      if (!res.writableEnded && !controller.signal.aborted) {
        controller.abort(new Error('Client disconnected'));
      }
      cleanup();
    });
    next();
  };
}

export function createRateLimiters(overrides = {}) {
  const cfg = { ...DEFAULT_RATE_LIMITS, ...overrides };
  const resolveStore = (name) => {
    if (typeof overrides.createStore === 'function') {
      return overrides.createStore(name);
    }
    return overrides.stores?.[name] || undefined;
  };
  const shared = {
    standardHeaders: 'draft-7',
    legacyHeaders: false
  };

  const withOptionalStore = (name, options) => {
    const store = resolveStore(name);
    return store ? { ...options, store } : options;
  };

  return {
    authLimiter: rateLimit(withOptionalStore('auth', {
      ...shared,
      windowMs: cfg.authWindowMs,
      limit: cfg.authMax,
      message: { error: 'تم تجاوز الحد المسموح لمحاولات الدخول. يرجى المحاولة بعد قليل.' }
    })),
    searchLimiter: rateLimit(withOptionalStore('search', {
      ...shared,
      windowMs: cfg.searchWindowMs,
      limit: cfg.searchMax,
      message: { error: 'تم إرسال طلبات بحث كثيرة خلال وقت قصير. يرجى الانتظار قليلاً.' }
    })),
    listingWriteLimiter: rateLimit(withOptionalStore('listingWrite', {
      ...shared,
      windowMs: cfg.listingWriteWindowMs,
      limit: cfg.listingWriteMax,
      message: { error: 'تم تجاوز الحد المسموح لطلبات إضافة الإعلانات. يرجى المحاولة لاحقاً.' }
    })),
    clientErrorLimiter: rateLimit(withOptionalStore('clientError', {
      ...shared,
      windowMs: cfg.clientErrorWindowMs,
      limit: cfg.clientErrorMax,
      message: { error: 'تم تجاوز الحد المسموح لتقارير الأخطاء.' }
    })),
    customRequestLimiter: rateLimit(withOptionalStore('customRequest', {
      ...shared,
      windowMs: cfg.customRequestWindowMs,
      limit: cfg.customRequestMax,
      message: { error: 'تم إرسال طلبات كثيرة خلال وقت قصير. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.' }
    })),
    adminLimiter: rateLimit(withOptionalStore('admin', {
      ...shared,
      windowMs: cfg.adminWindowMs ?? 60 * 1000,
      limit: cfg.adminMax ?? 120,
      message: { error: 'Too many admin API requests. Please wait a moment and try again.' }
    })),
    generalLimiter: rateLimit(withOptionalStore('general', {
      ...shared,
      windowMs: cfg.generalWindowMs,
      limit: cfg.generalMax,
      message: { error: 'تم تجاوز الحد المسموح للطلبات. يرجى المحاولة بعد قليل.' }
    }))
  };
}

const CLIENT_ABORT_ERROR_CODES = new Set(['ECONNABORTED', 'EPIPE', 'ECANCELED', 'ECONNRESET']);

function sendStaticFile(res, filePath, next) {
  res.sendFile(filePath, (err) => {
    if (!err) return;
    if (CLIENT_ABORT_ERROR_CODES.has(err.code) || res.headersSent) return;
    next(err);
  });
}

// Explicitly allowlisted public assets (do not expose repository root or internal backend files)
const PUBLIC_ROOT_FILES = [
  'app.css',
  'api-client.js',
  'capacitor-init.js',
  'admin-dashboard.js',
  'admin-helpers.js',
  'moderation-queue.js',
  'platform-settings-ui.js',
  'client-cache.js',
  'limits-and-guards.js',
  'network-guards.js',
  'media-storage.js',
  'error-reporting-client.js',
  'skeleton-loaders.js',
  'supabase-client.js',
  'bulk-inventory-actions.js',
  'seller-auth-guard.js',
  'seller-locale.js',
  'html-utils.js',
  'parts-search.js',
  'parts-search-ui.js',
  'home-trusted-sellers.js',
  'home-available-parts.js',
  'search-bar-enhanced.js',
  'camera-capture.js',
  'product-categories.js',
  'product-detail-helpers.js',
  'handwritten-sheet-ui.js',
  'visual-finder-ui.js',
  'custom-requests.js',
  'csv-import.js',
  'year-field.js',
  'buyer-navigation.js',
  'order-number.js',
  'order-date.js',
  'order-pagination.js',
  'order-notifications.js',
  'seller-app-install.js',
  'sw.js',
  'seller-app.webmanifest',
  'seller-app-offline.html',
  'seller-app-icon.png',
  'seller-app-icon.svg',
  'sample_spare_parts_import.csv'
];

const PUBLIC_PAGE_DIRS = [
  'admin',
  'home_page',
  'listing_page',
  'product_info_page',
  'sellers_page',
  'seller_profile',
  'visual_finder',
  'login',
  'account_access',
  'buyer_account',
  'seller_account',
  'seller_dashboard',
  'seller_product_creation',
  'seller_product_import',
  'seller_bulk_photo',
  'order_capture',
  'order_proof'
];

const ADMIN_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ADMIN_EMAIL_REGEX = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

export function createApp({
  rateLimitOverrides = {},
  jsonBodyLimit = MAX_JSON_BODY_SIZE,
  requestTimeoutMs = DEFAULT_TIMEOUTS.serverRequestMs,
  compressionOverrides = {},
  logger = console,
  env = process.env,
  verifyIdToken = verifySupabaseAccessToken,
  checkBuyerProfile = (uid, opts) => isBuyerProfileMember(uid, opts),
  insertCustomRequest = null,
  resolveAdmin = resolveAdminAccess,
  getAdminClient = getSupabaseAdminClient,
  sendAdminOtp = requestSupabaseEmailOtp,
  geocodeFetcher = fetch,
  whatsappFetcher = fetch,
  scanHandwrittenSheet = scanHandwrittenSheetWithGemini,
  analyzePhoto = analyzePartPhoto,
  errorMonitor = createErrorMonitor({ env, logger })
} = {}) {
  const instance = express();
  const upstashRateLimitConfig =
    !rateLimitOverrides.createStore && !rateLimitOverrides.stores
      ? resolveUpstashRateLimitConfig(env)
      : null;
  const effectiveRateLimitOverrides = upstashRateLimitConfig
    ? {
        ...rateLimitOverrides,
        createStore: (name) => createUpstashRateLimitStore({
          ...upstashRateLimitConfig,
          prefix: `souq:rl:${name}:`,
          logger
        })
      }
    : rateLimitOverrides;
  const {
    authLimiter,
    searchLimiter,
    listingWriteLimiter,
    clientErrorLimiter,
    customRequestLimiter,
    adminLimiter,
    generalLimiter
  } = createRateLimiters(effectiveRateLimitOverrides);
  const sellerPresignQuota = createClientRateLimiter({
    windowMs: rateLimitOverrides.sellerPresignWindowMs ?? DEFAULT_RATE_LIMITS.sellerPresignWindowMs,
    maxAttempts: rateLimitOverrides.sellerPresignMax ?? DEFAULT_RATE_LIMITS.sellerPresignMax,
    maxKeys: 2_000
  });
  // Per-seller quotas for costly/abusable seller tools (paid AI scan, Excel parsing)
  const sellerScanQuota = createClientRateLimiter({
    windowMs: rateLimitOverrides.sellerScanWindowMs ?? DEFAULT_RATE_LIMITS.sellerScanWindowMs,
    maxAttempts: rateLimitOverrides.sellerScanMax ?? DEFAULT_RATE_LIMITS.sellerScanMax,
    maxKeys: 2_000
  });
  // Bulk photo listing gets its own, higher per-seller bucket (120
  // photos/hour): a 20-photo batch would otherwise burn the whole
  // handwritten-sheet scan allowance. The paper-sheet bucket above is
  // untouched at 30/hour.
  const sellerBulkPhotoQuota = createClientRateLimiter({
    windowMs: rateLimitOverrides.sellerBulkPhotoWindowMs ?? DEFAULT_RATE_LIMITS.sellerBulkPhotoWindowMs,
    maxAttempts: rateLimitOverrides.sellerBulkPhotoMax ?? DEFAULT_RATE_LIMITS.sellerBulkPhotoMax,
    maxKeys: 2_000
  });
  const sellerXlsxQuota = createClientRateLimiter({
    windowMs: rateLimitOverrides.sellerXlsxWindowMs ?? DEFAULT_RATE_LIMITS.sellerXlsxWindowMs,
    maxAttempts: rateLimitOverrides.sellerXlsxMax ?? DEFAULT_RATE_LIMITS.sellerXlsxMax,
    maxKeys: 2_000
  });

  // Guest buyer photo analysis is a paid AI call: strict per-IP quota,
  // checked before Gemini. Logged-in buyers share the same IP bucket.
  const buyerPhotoQuota = createClientRateLimiter({
    windowMs: rateLimitOverrides.buyerPhotoWindowMs ?? 60 * 60 * 1000,
    maxAttempts: rateLimitOverrides.buyerPhotoMax ?? 5,
    maxKeys: 5_000
  });

  // Authenticated + active (non-suspended) seller profile, or null after
  // sending an Arabic error. Used by paid-AI and file-parsing endpoints so
  // buyer/anonymous accounts cannot burn Gemini quota or parser CPU.
  async function requireActiveSeller(req, res, featureLabel) {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return null;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return null;
    const { data: seller, error: profileError } = await adminClient.from('seller_profiles')
      .select('id,is_suspended').eq('id', ctx.claims.uid).maybeSingle();
    if (profileError) throw profileError;
    if (!seller || seller.is_suspended) {
      res.status(403).json({ error: `يلزم حساب تاجر نشط لاستخدام ${featureLabel}.` });
      return null;
    }
    return ctx;
  }

  function enforceSellerQuota(quota, key, res, message) {
    const result = quota.check(key);
    if (result.allowed) return true;
    res.set('Retry-After', String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))));
    res.status(429).json({ error: message });
    return false;
  }

  instance.disable('x-powered-by');
  instance.set('trust proxy', 1);

  instance.use((req, res, next) => {
    const requestId = crypto.randomUUID();
    req.requestId = requestId;
    res.set('X-Request-Id', requestId);
    next();
  });

  instance.use(createRequestTimeoutMiddleware(requestTimeoutMs));
  instance.use(createCompressionMiddleware(compressionOverrides));

  // Hoist immutable startup configuration to avoid recomputing headers/env parsing on every request
  const { 'Cache-Control': _ignoredCacheControl, ...staticSecurityHeaders } = buildSecurityHeaders(env, '/');
  const sellersPermissionsPolicy = buildSecurityHeaders(env, '/sellers')['Permissions-Policy'];
  const mediaStorageConfig = resolveMediaStorageConfig(env);
  const publicMediaConfig = buildPublicMediaConfig(env);
  const publicSupabaseConfig = resolvePublicSupabaseEnv(env);

  instance.use((req, res, next) => {
    res.set(staticSecurityHeaders);
    if (/^\/(sellers|sellers_page|listing_page)(\/|$)/i.test(req.path)) {
      res.set('Permissions-Policy', sellersPermissionsPolicy);
    }
    res.set('Cache-Control', resolveCacheControl(req.path));
    next();
  });

  // CORS for cross-origin API calls from Capacitor WebViews
  // (capacitor://localhost on iOS, https://localhost on Android) and any
  // other origin accepted by isAllowedRequestOrigin. Disallowed origins get
  // no CORS grant and the existing per-route origin checks still reject them.
  instance.use((req, res, next) => {
    const originHeader = String(req.headers?.origin || '').trim();
    const originAllowed = Boolean(originHeader) && isAllowedRequestOrigin(req, env);
    if (originAllowed) {
      res.set('Access-Control-Allow-Origin', originHeader);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
      res.set('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS' && originHeader && String(req.path || '').startsWith('/api/')) {
      if (originAllowed) {
        res.status(204).end();
      } else {
        res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      }
      return;
    }
    next();
  });

  // Cap incoming JSON and form payloads to prevent memory exhaustion
  const defaultJsonParser = express.json({ limit: jsonBodyLimit });
  instance.use((req, res, next) => {
    if (req.path === '/api/scan-handwritten-sheet' || req.path === '/api/seller/analyze-photo' || req.path === '/api/custom-requests/analyze-photo') {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });
  instance.use(express.urlencoded({ extended: false, limit: jsonBodyLimit }));

  // Lightweight, non-blocking health checks for uptime monitors (/health) and load balancers (/healthz)
  instance.get(['/health', '/healthz'], (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.status(200).json({
      status: 'ok',
      stateless: true,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      mediaProvider: mediaStorageConfig.provider,
      rateLimitStore: upstashRateLimitConfig ? 'upstash-redis' : 'memory',
      errorMonitoring: {
        enabled: Boolean(errorMonitor?.isEnabled?.()),
        provider: errorMonitor?.getProvider?.() || 'console-only'
      }
    });
  });

  // Tiered rate limiting: general ceiling plus stricter limits for auth, search, and listing creation
  instance.use(generalLimiter);
  instance.use(
    ['/login', '/login/*', '/auth/callback', '/auth/callback/*', '/account_access', '/account_access/*', '/buyer_account', '/buyer_account/*', '/seller_account', '/seller_account/*', '/api/auth', '/api/auth/*', '/api/account', '/api/account/*'],
    authLimiter
  );
  instance.use(
    ['/listing', '/listing/*', '/listing_page', '/listing_page/*', '/parts', '/parts/*', '/product', '/product/*', '/product_info_page', '/product_info_page/*', '/sellers', '/sellers/*', '/sellers_page', '/sellers_page/*', '/seller_profile', '/seller_profile/*', '/merchant', '/merchant/*', '/api/sellers', '/api/sellers/*', '/api/search', '/api/search/*'],
    searchLimiter
  );
  instance.use(
    ['/seller_product_creation', '/seller_product_creation/*', '/seller_product_import', '/seller_product_import/*', '/seller_bulk_photo', '/seller_bulk_photo/*', '/seller/create', '/seller/import', '/seller/bulk-photos', '/api/listings', '/api/listings/*', '/api/media', '/api/media/*', '/api/import', '/api/import/*', '/api/scan-handwritten-sheet', '/api/seller/orders'],
    listingWriteLimiter
  );
  instance.use(['/api/monitoring', '/api/monitoring/*'], clientErrorLimiter);
  instance.use(['/api/custom-requests', '/api/custom-requests/*', '/api/orders/request'], customRequestLimiter);
  instance.use(['/api/leads'], clientErrorLimiter);
  instance.use(['/api/admin', '/api/admin/*'], adminLimiter);

  // Non-blocking client error ingestion endpoint (immediately acknowledges 202 and dispatches asynchronously)
  instance.post('/api/monitoring/client-error', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }
    const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 500) : '';
    if (!message) {
      res.status(400).json({ error: 'بيانات الخطأ غير صالحة.' });
      return;
    }
    const page = typeof req.body?.page === 'string' ? req.body.page.slice(0, 200) : '/';
    const source = typeof req.body?.source === 'string' ? req.body.source.slice(0, 300) : '';
    const stack = typeof req.body?.stack === 'string' ? req.body.stack.slice(0, 2000) : '';
    const lineno = Number.isFinite(Number(req.body?.lineno)) ? Number(req.body.lineno) : null;
    const colno = Number.isFinite(Number(req.body?.colno)) ? Number(req.body.colno) : null;
    const timestamp = new Date().toISOString();

    logger?.error?.(JSON.stringify({
      level: 'error',
      event: 'client_runtime_error',
      timestamp,
      requestId: req.requestId || null,
      page,
      source,
      lineno,
      colno,
      message,
      ...(stack ? { stack } : {})
    }));
    errorMonitor?.captureException?.(new Error(message), {
      source: 'client',
      event: 'client_runtime_error',
      page,
      path: page,
      stack,
      extra: { source, lineno, colno, requestId: req.requestId || null }
    });

    res.status(202).json({ accepted: true });
  });

  // Server-side rate-limited custom part request endpoint (prevents direct anon PostgREST flooding)
  instance.post('/api/custom-requests', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    let verifiedUser = null;
    const authHeader = String(req.headers.authorization || '').trim();
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      try {
        const claims = await verifyIdToken(authHeader.slice(7).trim(), { env, signal: req.abortSignal });
        if (claims?.uid && !claims.isAnonymous) {
          verifiedUser = { uid: claims.uid, isAnonymous: false };
          req.userId = claims.uid;
        }
      } catch {
        // Unauthenticated / expired token is ignored for public custom requests
      }
    }
    if (req.timedOut || res.headersSent) return;

    let payload;
    try {
      payload = buildCustomRequestPayload(req.body || {}, verifiedUser);
    } catch (validationErr) {
      res.status(400).json({ error: validationErr?.message || 'بيانات الطلب غير صالحة.' });
      return;
    }

    const requestId = crypto.randomUUID();
    const row = {
      id: requestId,
      car_details: payload.carDetails,
      part_description: payload.partDescription,
      whatsapp_phone: payload.whatsappPhone,
      status: 'pending',
      source: payload.source || 'home_page',
      ...(payload.vin ? { vin: payload.vin } : {}),
      ...(payload.requesterName ? { requester_name: payload.requesterName } : {}),
      ...(payload.userId ? { user_id: payload.userId } : {})
    };

    if (typeof insertCustomRequest === 'function') {
      await insertCustomRequest(row, { req, env });
    } else {
      const secretKey = String(env.SUPABASE_SECRET_KEY || '').trim();
      if (!secretKey) {
        res.status(503).json({
          error: 'خدمة حفظ الطلبات عبر الخادم غير مفعّلة حاليًا.',
          fallbackAllowed: true
        });
        return;
      }
      const adminClient = getSupabaseAdminClient(env);
      const { error } = await adminClient.from('custom_requests').insert(row);
      if (error) {
        const errCode = String(error.code || '');
        const errMsg = String(error.message || '').toLowerCase();
        const isServerGrantOrKeyError =
          errCode === '42501' ||
          errCode === 'PGRST301' ||
          errMsg.includes('permission denied') ||
          errMsg.includes('invalid api key') ||
          errMsg.includes('jwt');

        if (isServerGrantOrKeyError && publicSupabaseConfig?.supabaseUrl && publicSupabaseConfig?.supabasePublishableKey) {
          // 1. If the caller is signed in, insert using their own authenticated JWT (permitted by 006 RLS)
          if (verifiedUser && authHeader.toLowerCase().startsWith('bearer ')) {
            try {
              const userRes = await fetch(`${publicSupabaseConfig.supabaseUrl}/rest/v1/custom_requests`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  apikey: publicSupabaseConfig.supabasePublishableKey,
                  Authorization: authHeader,
                  Prefer: 'return=minimal'
                },
                body: JSON.stringify(row),
                signal: req.abortSignal
              });
              if (userRes.ok) {
                if (req.timedOut || res.headersSent) return;
                res.status(201).json({
                  id: requestId,
                  referenceCode: requestId.replace(/-/g, '').slice(0, 8).toUpperCase()
                });
                return;
              }
            } catch {
              // continue to RPC fallback
            }
          }

          // 2. Try the rate-limited public RPC from migration 008 (works for guests too)
          try {
            const rpcHeaders = {
              'Content-Type': 'application/json',
              apikey: publicSupabaseConfig.supabasePublishableKey
            };
            if (verifiedUser && authHeader.toLowerCase().startsWith('bearer ')) {
              rpcHeaders.Authorization = authHeader;
            }
            const rpcRes = await fetch(`${publicSupabaseConfig.supabaseUrl}/rest/v1/rpc/submit_public_custom_request`, {
              method: 'POST',
              headers: rpcHeaders,
              body: JSON.stringify({
                p_car_details: payload.carDetails,
                p_part_description: payload.partDescription,
                p_whatsapp_phone: payload.whatsappPhone,
                p_vin: payload.vin || null,
                p_requester_name: payload.requesterName || null,
                p_source: payload.source || 'home_page'
              }),
              signal: req.abortSignal
            });
            if (rpcRes.ok) {
              const rpcIdRaw = await rpcRes.json().catch(() => requestId);
              const savedId = typeof rpcIdRaw === 'string' && rpcIdRaw.trim() ? rpcIdRaw.trim() : requestId;
              if (req.timedOut || res.headersSent) return;
              res.status(201).json({
                id: savedId,
                referenceCode: savedId.replace(/-/g, '').slice(0, 8).toUpperCase()
              });
              return;
            }
          } catch {
            // continue to 503 fallback response
          }

          logger?.warn?.(JSON.stringify({
            level: 'warn',
            event: 'custom_request_service_role_grant_missing',
            timestamp: new Date().toISOString(),
            requestId: req.requestId || null,
            userId: req.userId || null,
            code: errCode || null,
            hint: 'Run supabase/migrations/008_verified_seller_auto_approve.sql in Supabase SQL Editor to grant service_role privileges and enable guest custom requests.'
          }));
          res.status(503).json({
            error: 'خدمة حفظ الطلبات للزوار تحتاج تفعيل صلاحيات قاعدة البيانات (ملف 008) أو تسجيل الدخول أولاً.',
            code: 'migration_008_required',
            fallbackAllowed: true
          });
          return;
        }

        logger?.error?.(JSON.stringify({
          level: 'error',
          event: 'custom_request_insert_failed',
          timestamp: new Date().toISOString(),
          requestId: req.requestId || null,
          userId: req.userId || null,
          code: errCode || null,
          message: error.message || 'Database insert failed'
        }));
        res.status(500).json({ error: 'تعذر حفظ طلبك حالياً. يرجى المحاولة مرة أخرى.' });
        return;
      }
    }

    if (req.timedOut || res.headersSent) return;
    res.status(201).json({
      id: requestId,
      referenceCode: requestId.replace(/-/g, '').slice(0, 8).toUpperCase()
    });
  }));

  // Public non-secret client config (Supabase URL + publishable key, plus optional scoped Google Maps browser key; NEVER secret keys)
  instance.get('/api/config/public', (req, res) => {
    const googleMapsApiKey = String(env.VITE_GOOGLE_MAPS_API_KEY || env.GOOGLE_MAPS_API_KEY || '').trim();
    const mobileApiBaseUrl = resolveMobileApiBaseUrl(env);
    res.set('Cache-Control', 'public, max-age=60');
    res.json({
      ...publicSupabaseConfig,
      googleMapsApiKey,
      googleMapsEnabled: Boolean(googleMapsApiKey),
      apiBaseUrl: mobileApiBaseUrl,
      mobileApiBaseUrl
    });
  });

  // In-app account deletion (required by Apple App Store / Google Play):
  // requires a verified Bearer token plus an explicit DELETE confirmation,
  // then removes the caller's buyer/seller profiles and auth user using the
  // server-only Supabase secret key. Orders referencing the user via
  // RESTRICT foreign keys can make Supabase refuse the auth deletion, which
  // is reported as a generic failure without leaking database details.
  const handleDeleteAccount = asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً لحذف الحساب.' });
      return;
    }

    let claims;
    try {
      claims = await verifyIdToken(authHeader.slice(7).trim(), { env, signal: req.abortSignal });
    } catch {
      res.status(401).json({ error: 'انتهت صلاحية جلسة الدخول أو أنها غير صالحة.' });
      return;
    }
    if (req.timedOut || res.headersSent) return;

    if (!claims?.uid || claims.isAnonymous) {
      res.status(403).json({ error: 'لا يمكن حذف حساب زائر أو حساب غير مسجل.' });
      return;
    }

    const confirmation = String(req.body?.confirmation ?? req.body?.confirmText ?? '').trim();
    const confirmFlag = req.body?.confirm === true || req.body?.confirmDelete === true;
    if (confirmation !== 'DELETE' && !confirmFlag) {
      res.status(400).json({ error: 'يرجى كتابة DELETE لتأكيد حذف الحساب نهائيًا.' });
      return;
    }

    const userId = claims.uid;
    let adminClient;
    try {
      adminClient = getAdminClient(env);
    } catch {
      res.status(503).json({ error: 'خدمة حذف الحساب غير مفعّلة حاليًا على الخادم.' });
      return;
    }

    for (const table of ['buyer_profiles', 'seller_profiles']) {
      try {
        const { error } = await adminClient.from(table).delete().eq('id', userId);
        if (error) {
          logger?.warn?.(JSON.stringify({
            level: 'warn',
            event: 'account_delete_profile_cleanup_failed',
            timestamp: new Date().toISOString(),
            requestId: req.requestId || null,
            userId,
            table,
            code: String(error.code || '')
          }));
        }
      } catch {
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: 'account_delete_profile_cleanup_failed',
          timestamp: new Date().toISOString(),
          requestId: req.requestId || null,
          userId,
          table
        }));
      }
    }
    if (req.timedOut || res.headersSent) return;

    const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId);
    if (deleteError) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'account_delete_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId,
        code: String(deleteError.code || deleteError.status || '')
      }));
      res.status(502).json({ error: 'تعذر حذف الحساب حاليًا. يرجى المحاولة مرة أخرى أو التواصل مع الدعم.' });
      return;
    }

    res.status(200).json({ deleted: true, userId });
  });
  instance.delete(['/api/account', '/api/account/delete'], handleDeleteAccount);
  instance.post('/api/account/delete', handleDeleteAccount);

  // Public non-secret cloud media configuration (never exposes storage credentials)
  instance.get('/api/media/config', (req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    res.json(publicMediaConfig);
  });

  // Downloadable Excel (.xlsx) seller import template with native dropdown menus
  let cachedImportTemplateBuffer = null;
  instance.get(['/api/import-template.xlsx', '/sample_spare_parts_import.xlsx'], asyncHandler(async (req, res) => {
    if (!cachedImportTemplateBuffer) {
      cachedImportTemplateBuffer = await buildSellerImportTemplateWorkbook();
    }
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', 'attachment; filename="souq-al-asli-parts-template.xlsx"');
    res.set('Cache-Control', 'public, max-age=3600');
    res.set('X-Content-Type-Options', 'nosniff');
    res.status(200).send(cachedImportTemplateBuffer);
  }));

  // Parse uploaded Excel (.xlsx) files safely into normalized staging rows
  instance.post(
    '/api/import/parse-xlsx',
    express.raw({
      type: '*/*',
      limit: MAX_XLSX_FILE_BYTES
    }),
    asyncHandler(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const ctx = await requireActiveSeller(req, res, 'استيراد ملفات Excel');
      if (!ctx) return;
      if (!enforceSellerQuota(sellerXlsxQuota, `xlsx:${ctx.claims.uid}`, res,
        'تم تجاوز حد قراءة ملفات Excel خلال هذه الساعة. يرجى المحاولة لاحقاً.')) return;
      const rawBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      try {
        const rows = await parseImportWorkbookBuffer(rawBuffer);
        res.status(200).json({ rows, rowCount: rows.length });
      } catch (parseErr) {
        res.status(400).json({ error: parseErr?.message || 'تعذر قراءة ملف Excel (.xlsx).' });
      }
    })
  );

  // Vision AI Handwritten Sheet Scanner (Sales Order mode & Inventory mode)
  instance.post(
    '/api/scan-handwritten-sheet',
    express.json({ limit: '12mb' }),
    asyncHandler(async (req, res) => {
      req.setTimeout?.(65_000);
      res.setTimeout?.(65_000);
      res.set('Cache-Control', 'no-store');
      if (!isAllowedRequestOrigin(req, env)) {
        res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
        return;
      }

      const ctx = await requireActiveSeller(req, res, 'ماسح الأوراق');
      if (!ctx) return;
      req.userId = ctx.claims.uid;

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const requestedMode = String(body.mode || SCAN_MODES.SALES_ORDER).trim().toLowerCase();
      if (requestedMode !== SCAN_MODES.SALES_ORDER && requestedMode !== SCAN_MODES.INVENTORY) {
        res.status(400).json({ error: 'وضع المسح غير صالح. استخدم sales_order أو inventory.' });
        return;
      }

      let rawBase64 = String(body.imageBase64 || body.image || '').trim();
      let mimeType = String(body.mimeType || '').trim().toLowerCase();
      const dataUrlMatch = rawBase64.match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
      if (dataUrlMatch) {
        mimeType = mimeType || dataUrlMatch[1].toLowerCase();
        rawBase64 = dataUrlMatch[2];
      }
      rawBase64 = rawBase64.replace(/\s+/g, '');

      if (!ALLOWED_SCAN_MIME_TYPES.includes(mimeType)) {
        res.status(400).json({ error: 'نوع الصورة غير مدعوم. يرجى رفع صورة JPG أو PNG أو WebP.' });
        return;
      }
      if (!rawBase64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(rawBase64)) {
        res.status(400).json({ error: 'بيانات الصورة غير صالحة.' });
        return;
      }

      const decodedBytes = Math.floor((rawBase64.length * 3) / 4) - (rawBase64.endsWith('==') ? 2 : (rawBase64.endsWith('=') ? 1 : 0));
      if (decodedBytes <= 0 || decodedBytes > MAX_SCAN_IMAGE_BYTES) {
        res.status(413).json({ error: 'حجم الصورة يتجاوز الحد المسموح (8 ميجابايت).' });
        return;
      }

      const vehicleContext = typeof body.vehicleContext === 'string' ? body.vehicleContext.trim().slice(0, 160) : '';

      if (!enforceSellerQuota(sellerScanQuota, `scan:${ctx.claims.uid}`, res,
        'تم تجاوز حد مسح الأوراق خلال هذه الساعة. يرجى المحاولة لاحقاً.')) return;

      try {
        const rawExtraction = await scanHandwrittenSheet({
          imageBase64: rawBase64,
          mimeType,
          mode: requestedMode,
          vehicleContext,
          env,
          abortSignal: req.abortSignal
        });
        if (req.timedOut || res.headersSent) return;
        const normalized = requestedMode === SCAN_MODES.SALES_ORDER
          ? postProcessSalesOrderScanResult(rawExtraction)
          : postProcessInventoryScanResult(rawExtraction);
        res.status(200).json(normalized);
      } catch (scanErr) {
        if (req.timedOut || res.headersSent) return;
        const upstreamStatus = Number(scanErr?.status || scanErr?.statusCode || 502);
        // Map 502/503/504/403 away from reverse-proxy intercepted HTML error pages so JSON error always reaches the UI
        const safeHttpStatus = upstreamStatus === 504
          ? 408
          : (upstreamStatus === 502 || upstreamStatus === 503 || upstreamStatus === 403)
            ? 500
            : (upstreamStatus >= 400 && upstreamStatus < 600 ? upstreamStatus : 500);
        res.status(safeHttpStatus).json({
          error: scanErr?.message || 'تعذر قراءة الورقة بخط اليد حالياً.',
          upstreamStatus
        });
      }
    })
  );

  // Stateless SigV4 presigned PUT endpoint for direct browser -> Cloudflare R2 / AWS S3 uploads
  instance.post('/api/media/presign', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const cfg = mediaStorageConfig;
    if (cfg.provider !== 's3' || !cfg.s3) {
      res.status(503).json({ error: 'تخزين الكائنات السحابي (S3/R2) غير مفعّل حاليًا.' });
      return;
    }

    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) {
      logger?.warn?.(JSON.stringify({
        level: 'warn',
        event: 'media_presign_denied',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        reason: 'missing_bearer_token'
      }));
      res.status(401).json({ error: 'مطلوب تسجيل الدخول قبل رفع صور القطع.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    let verified;
    try {
      verified = await verifyIdToken(token, { env, signal: req.abortSignal });
    } catch (authErr) {
      if (req.timedOut || res.headersSent) return;
      logger?.warn?.(JSON.stringify({
        level: 'warn',
        event: 'media_presign_denied',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        reason: 'invalid_token'
      }));
      res.status(authErr?.status || 401).json({ error: authErr?.message || 'رمز المصادقة غير صالح.' });
      return;
    }
    if (req.timedOut || res.headersSent) return;

    req.userId = verified?.uid || null;

    const isBuyerViaClaims = Boolean(
      verified?.isAnonymous ||
      verified?.provider === 'anonymous' ||
      verified?.isBuyer === true ||
      verified?.appAccountType === 'buyer' ||
      verified?.accountType === 'buyer' ||
      /@buyer-login\.souqalasli\.com$/i.test(String(verified?.email || ''))
    );
    const isBuyerViaDb = !isBuyerViaClaims && typeof checkBuyerProfile === 'function'
      ? Boolean(await checkBuyerProfile(verified?.uid, { env, signal: req.abortSignal }))
      : false;
    if (req.timedOut || res.headersSent) return;

    if (isBuyerViaClaims || isBuyerViaDb) {
      logger?.warn?.(JSON.stringify({
        level: 'warn',
        event: 'media_presign_denied',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: req.userId,
        reason: 'non_seller_account'
      }));
      res.status(403).json({ error: 'رفع صور الإعلانات متاح لحسابات التجار المسجلين فقط.' });
      return;
    }

    const quota = sellerPresignQuota.check(`presign:${verified.uid}`);
    if (!quota.allowed) {
      logger?.warn?.(JSON.stringify({
        level: 'warn',
        event: 'media_presign_rate_limited',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: req.userId
      }));
      res.status(429).json({ error: 'تم تجاوز الحد المسموح لرفع الصور خلال هذه الساعة. يرجى المحاولة لاحقاً.' });
      return;
    }

    const contentType = String(req.body?.contentType || '').trim().toLowerCase();
    if (!ALLOWED_IMAGE_MIME_TYPES.includes(contentType)) {
      res.status(400).json({ error: 'صيغة الصورة غير مدعومة. استخدم JPG أو PNG أو WebP.' });
      return;
    }

    const sizeBytes = Number(req.body?.sizeBytes);
    if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
      res.status(400).json({ error: 'حجم الصورة غير صالح.' });
      return;
    }
    if (sizeBytes > MAX_IMAGE_FILE_BYTES) {
      res.status(413).json({ error: 'حجم الصورة يتجاوز الحد الأقصى المسموح به (5 ميجابايت).' });
      return;
    }

    const objectKey = buildSafeObjectKey({ uid: verified.uid, contentType });
    const signed = createS3PresignedPutUrl({
      endpoint: cfg.s3.endpoint,
      region: cfg.s3.region,
      bucket: cfg.s3.bucket,
      accessKeyId: cfg.s3.accessKeyId,
      secretAccessKey: cfg.s3.secretAccessKey,
      publicBaseUrl: cfg.s3.publicBaseUrl,
      objectKey,
      contentType
    });

    res.status(200).json(signed);
  }));

  // ---------------------------------------------------------------------------
  // Protected Admin Control Center APIs (/api/admin/*)
  // ---------------------------------------------------------------------------

  async function authenticateAdminRequest(req, res, { requireAdmin = true, requireSuperAdmin = false } = {}) {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'Request origin is not allowed.' });
      return null;
    }

    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return null;
    }

    const token = authHeader.slice(7).trim();
    let claims;
    try {
      claims = await verifyIdToken(token, { env, signal: req.abortSignal });
    } catch {
      if (req.timedOut || res.headersSent) return null;
      res.status(401).json({ error: 'Your session has expired or is invalid. Please sign in again.' });
      return null;
    }
    if (req.timedOut || res.headersSent) return null;

    if (!claims?.uid || claims.isAnonymous) {
      res.status(401).json({ error: 'Anonymous sessions cannot access admin APIs.' });
      return null;
    }
    req.userId = claims.uid;

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    const access = await resolveAdmin(claims, { env, adminClient });
    if (req.timedOut || res.headersSent) return null;

    if (requireAdmin && !access.isAdmin) {
      logger?.warn?.(JSON.stringify({
        level: 'warn',
        event: 'admin_api_forbidden',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: claims.uid,
        path: req.originalUrl || req.path
      }));
      res.status(403).json({ error: 'Administrator privileges are required for this action.' });
      return null;
    }

    if (requireSuperAdmin && access.role !== 'super_admin') {
      logger?.warn?.(JSON.stringify({
        level: 'warn',
        event: 'admin_super_admin_required',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: claims.uid,
        email: access.email,
        path: req.originalUrl || req.path
      }));
      res.status(403).json({ error: 'Super administrator privileges are required for this action.' });
      return null;
    }

    return { claims, access, adminClient };
  }

  function requireConfiguredAdminClient(ctx, res) {
    if (ctx.adminClient) return ctx.adminClient;
    res.status(503).json({
      error: 'Server admin operations require SUPABASE_SECRET_KEY to be configured in environment variables.'
    });
    return null;
  }

  // Per-IP ceiling for seller photo analysis. The real bound is the
  // per-seller quota below (bulk 120/hour, creation 30/hour); this only
  // stops unauthenticated hammering, so it sits above one seller's
  // combined hourly allowance instead of throttling a 20-photo batch.
  const analyzePhotoLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 180, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: 'تم تجاوز حد تحليل الصور. حاول لاحقاً.' }
  });

  // Single-photo AI prefill shared by buyer custom requests (guest, strict
  // per-IP quota), seller creation (active seller + 30/hour scan quota)
  // and bulk photo listing (source:'bulk', own 120/hour bucket). The
  // image is analysed in-memory only; nothing is stored or logged.
  async function handlePhotoPrefill(req, res) {
    let images;
    try {
      images = validateBatchPhotoImages([req.body?.image]);
    } catch (err) {
      res.status(400).json({ error: err.message });
      return;
    }
    try {
      const suggestion = await analyzePhoto({ image: images[0], env, abortSignal: req.abortSignal });
      if (!req.timedOut && !res.headersSent) res.status(200).json({ suggestion });
    } catch (err) {
      logger?.error?.(JSON.stringify({ event: 'photo_prefill_failed', requestId: req.requestId || null, status: Number(err?.status || err?.statusCode) || null }));
      if (!req.timedOut && !res.headersSent) {
        const unavailable = Number(err?.status || err?.statusCode) === 503;
        const message = err?.code === 'GEMINI_NOT_CONFIGURED'
          ? 'خدمة تحليل الصور غير مفعّلة حالياً. كمّل بياناتك يدوياً.'
          : unavailable
            ? 'خدمة تحليل الصور مشغولة حالياً. كمّل بياناتك يدوياً أو حاول بعد قليل.'
            : 'تعذر تحليل الصورة حالياً. كمّل بياناتك يدوياً.';
        res.status(unavailable ? 503 : 502).json({ error: message });
      }
    }
  }

  instance.post('/api/custom-requests/analyze-photo', express.json({ limit: '1mb' }), asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }
    if (!enforceSellerQuota(buyerPhotoQuota, req.ip || 'unknown', res, 'وصلت لحد تحليل الصور. كمّل بياناتك يدوياً أو حاول بعد ساعة.')) return;
    await handlePhotoPrefill(req, res);
  }));

  instance.post('/api/seller/analyze-photo', analyzePhotoLimiter, express.json({ limit: '1mb' }), asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }
    const ctx = await requireActiveSeller(req, res, 'تحليل الصور');
    if (!ctx) return;
    // Quota routing: bulk listing (source:'bulk') draws on its own
    // 120/hour bucket; the single-photo creation wizard keeps the
    // 30/hour scan bucket. `source` is only a routing hint — the same
    // active seller could claim the bulk bucket from creation, but the
    // bulk page legitimately offers it at the same per-photo cost, and
    // the handwritten-sheet bucket (scan:<uid>) is never touched here.
    if (req.body?.source === 'bulk') {
      if (!enforceSellerQuota(sellerBulkPhotoQuota, `bulk:${ctx.claims.uid}`, res, 'وصلت لحد تحليل الصور بالذكاء الاصطناعي (120 صورة في الساعة). حاول بعد ساعة.')) return;
    } else if (!enforceSellerQuota(sellerScanQuota, ctx.claims.uid, res, 'وصلت لحد تحليل الصور بالذكاء الاصطناعي. حاول بعد ساعة.')) return;
    await handlePhotoPrefill(req, res);
  }));

  // POST /api/admin/auth/send-otp — verifies email is an authorized admin before requesting a Supabase Email OTP
  instance.post('/api/admin/auth/send-otp', authLimiter, asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'Request origin is not allowed.' });
      return;
    }

    const rawEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!rawEmail) {
      res.status(400).json({ error: 'Enter a valid administrator email address.' });
      return;
    }
    if (rawEmail.includes(',')) {
      res.status(400).json({ error: 'Your email address contains a comma (,). Did you mean a period (.) instead?' });
      return;
    }
    if (!ADMIN_EMAIL_REGEX.test(rawEmail)) {
      res.status(400).json({ error: 'Enter a valid administrator email address.' });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    const authorized = await isAuthorizedAdminEmail(rawEmail, { env, adminClient });
    if (req.timedOut || res.headersSent) return;

    if (!authorized) {
      logger?.warn?.(JSON.stringify({
        level: 'warn',
        event: 'admin_otp_denied_unauthorized_email',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null
      }));
      res.status(403).json({ error: 'No administrator account was found for that email address.' });
      return;
    }

    try {
      const redirectTo = `${resolveSiteOrigin(req, env)}/admin`;
      await sendAdminOtp(rawEmail, {
        env,
        createUser: true,
        redirectTo,
        signal: req.abortSignal
      });
      if (req.timedOut || res.headersSent) return;
      res.status(200).json({ sent: true, email: rawEmail });
    } catch (err) {
      if (req.timedOut || res.headersSent) return;
      const msg = String(err?.message || '').toLowerCase();
      if (err?.status === 429 || msg.includes('rate limit') || msg.includes('security purposes')) {
        res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute and try again.' });
        return;
      }
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_otp_send_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        status: err?.status || null,
        message: err?.message || 'Unknown error'
      }));
      res.status(502).json({ error: 'Could not send verification email right now. Please try again shortly.' });
    }
  }));

  // GET /api/admin/me — returns { isAdmin, role, email } for UI route guard & header Admin Panel link
  instance.get('/api/admin/me', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    res.status(200).json({
      isAdmin: Boolean(ctx.access.isAdmin),
      role: ctx.access.role || null,
      email: ctx.access.email || null
    });
  }));

  const DEFAULT_TRENDING_CHIPS_LIST = [
    'اسكترا كورولا 2015',
    'كباس تكييف كيا سيراتو',
    'فتيس نيسان صني سوبر صالون',
    'مساعدين هيونداي MD'
  ];

  function sanitizePlatformTrendingChips(rawChips) {
    const list = Array.isArray(rawChips) ? rawChips : DEFAULT_TRENDING_CHIPS_LIST;
    const seen = new Set();
    const clean = [];
    for (const item of list) {
      const text = String(item || '').trim().slice(0, 80);
      if (!text || seen.has(text)) continue;
      seen.add(text);
      clean.push(text);
      if (clean.length >= 12) break;
    }
    return clean;
  }

  function isMissingTrendingVisibilityColumnError(err) {
    const code = String(err?.code || '').trim();
    const msg = String(err?.message || err?.details || '').toLowerCase();
    return code === '42703' || code === 'PGRST204' || msg.includes('show_trending_chips');
  }

  function normalizePlatformSettingsPayload(row = null, fallbackShowTrending = false) {
    const raw = row && typeof row === 'object' ? row : {};
    const showTrendingChips = typeof raw.show_trending_chips === 'boolean'
      ? raw.show_trending_chips
      : typeof raw.showTrendingChips === 'boolean'
        ? raw.showTrendingChips
        : Boolean(fallbackShowTrending);
    return {
      id: 1,
      bannerEnabled: Boolean(raw.banner_enabled ?? raw.bannerEnabled),
      bannerTextAr: String(raw.banner_text_ar ?? raw.bannerTextAr ?? '').trim().slice(0, 240),
      bannerTextEn: String(raw.banner_text_en ?? raw.bannerTextEn ?? '').trim().slice(0, 240),
      autoApproveListings: Boolean(raw.auto_approve_listings ?? raw.autoApproveListings),
      maintenanceMode: Boolean(raw.maintenance_mode ?? raw.maintenanceMode),
      showTrendingChips,
      trendingChips: sanitizePlatformTrendingChips(raw.trending_chips ?? raw.trendingChips),
      updatedAt: raw.updated_at || raw.updatedAt || null
    };
  }

  async function readFallbackShowTrendingFlag(adminClient) {
    if (!adminClient) return false;
    try {
      const { data: logs, error } = await adminClient
        .from('admin_audit_logs')
        .select('details')
        .eq('action', 'settings.update')
        .eq('target_type', 'platform_settings')
        .order('created_at', { ascending: false })
        .limit(5);
      if (!error && Array.isArray(logs)) {
        for (const entry of logs) {
          if (typeof entry?.details?.showTrendingChips === 'boolean') {
            return entry.details.showTrendingChips;
          }
        }
      }
    } catch {
      // Ignore fallback read failure; default stays hidden (false)
    }
    return false;
  }

  // GET /api/platform-settings — public storefront settings including admin-controlled trending chips visibility
  instance.get('/api/platform-settings', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    if (!adminClient) {
      res.status(200).json({ settings: normalizePlatformSettingsPayload(null, false) });
      return;
    }

    try {
      const { data, error } = await adminClient
        .from('platform_settings')
        .select('*')
        .eq('id', 1)
        .maybeSingle();

      if (error) {
        const fallbackShow = await readFallbackShowTrendingFlag(adminClient);
        res.status(200).json({ settings: normalizePlatformSettingsPayload(null, fallbackShow) });
        return;
      }

      const hasColumn = data && typeof data.show_trending_chips === 'boolean';
      const fallbackShow = hasColumn ? data.show_trending_chips : await readFallbackShowTrendingFlag(adminClient);
      res.status(200).json({ settings: normalizePlatformSettingsPayload(data, fallbackShow) });
    } catch {
      res.status(200).json({ settings: normalizePlatformSettingsPayload(null, false) });
    }
  }));

  // PUT /api/admin/platform-settings — admin only: update platform_settings & trending chips visibility toggle
  instance.put('/api/admin/platform-settings', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const nowIso = new Date().toISOString();
    const sanitized = {
      banner_enabled: Boolean(body.bannerEnabled),
      banner_text_en: String(body.bannerTextEn || '').trim().slice(0, 240),
      banner_text_ar: String(body.bannerTextAr || '').trim().slice(0, 240),
      auto_approve_listings: Boolean(body.autoApproveListings),
      maintenance_mode: Boolean(body.maintenanceMode),
      show_trending_chips: Boolean(body.showTrendingChips),
      trending_chips: sanitizePlatformTrendingChips(body.trendingChips),
      updated_at: nowIso,
      updated_by: ctx.claims.uid || null
    };

    const fullPayload = { id: 1, ...sanitized };
    let { error } = await adminClient
      .from('platform_settings')
      .upsert(fullPayload, { onConflict: 'id' });

    // Graceful fallback if migration 017_trending_chips_visibility.sql has not been applied yet
    if (error && isMissingTrendingVisibilityColumnError(error)) {
      const { show_trending_chips: _omitted, ...legacyPayload } = fullPayload;
      const retry = await adminClient
        .from('platform_settings')
        .upsert(legacyPayload, { onConflict: 'id' });
      error = retry.error;
    }

    if (error) {
      res.status(502).json({ error: 'Failed to save site settings. Please try again.' });
      return;
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: String(ctx.access.email || ctx.claims.email || ''),
        action: 'settings.update',
        targetType: 'platform_settings',
        targetId: '1',
        details: {
          bannerEnabled: sanitized.banner_enabled,
          autoApproveListings: sanitized.auto_approve_listings,
          maintenanceMode: sanitized.maintenance_mode,
          showTrendingChips: sanitized.show_trending_chips,
          trendingChipCount: sanitized.trending_chips.length
        }
      },
      { logger }
    );

    res.status(200).json({
      settings: normalizePlatformSettingsPayload(fullPayload, sanitized.show_trending_chips)
    });
  }));

  // GET /api/admin/users — lists sellers (with auth ban status & listing counts), buyers (with order counts), and admin team
  instance.get('/api/admin/users', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const fetchAllAdminListings = async () => {
      const cols = 'id, seller_id, make, model, year, status, is_available, track_inventory, quantity, reserved_quantity, created_at, updated_at';
      const probe = adminClient.from('listings').select(cols);
      if (typeof probe.range !== 'function') {
        return probe.limit(5000);
      }
      const PAGE_SIZE = 1000;
      const MAX_ROWS = 5000;
      const allRows = [];
      for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
        const { data, error } = await adminClient
          .from('listings')
          .select(cols)
          .range(from, from + PAGE_SIZE - 1);
        if (error) return { data: allRows, error };
        const batch = Array.isArray(data) ? data : [];
        allRows.push(...batch);
        if (batch.length < PAGE_SIZE) break;
      }
      return { data: allRows, error: null };
    };

    const [sellersRes, buyersRes, listingsRes, ordersRes, adminsRes, authUsersRes] = await Promise.all([
      adminClient.from('seller_profiles').select('*').order('created_at', { ascending: false }).limit(500),
      adminClient.from('buyer_profiles').select('*').order('created_at', { ascending: false }).limit(500),
      fetchAllAdminListings(),
      adminClient.from('orders').select('id, buyer_id, seller_id, status, created_at, updated_at').limit(5000),
      adminClient.from('admins').select('user_id, email, role, created_at').order('created_at', { ascending: true }),
      adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 })
    ]);

    if (req.timedOut || res.headersSent) return;

    if (sellersRes.error || buyersRes.error) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_users_query_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        sellerError: sellersRes.error?.message || null,
        buyerError: buyersRes.error?.message || null
      }));
      res.status(500).json({ error: 'Failed to load marketplace user directories.' });
      return;
    }

    const pickLatestIso = (...candidates) => {
      let bestMs = -1;
      let bestIso = null;
      for (const value of candidates) {
        if (!value) continue;
        const ms = new Date(value).getTime();
        if (Number.isFinite(ms) && ms > bestMs) {
          bestMs = ms;
          bestIso = value;
        }
      }
      return bestIso;
    };

    const authById = new Map();
    const authUsers = authUsersRes?.data?.users || [];
    for (const u of authUsers) {
      const bannedUntil = u.banned_until || null;
      const isBanned = Boolean(bannedUntil && new Date(bannedUntil).getTime() > Date.now());
      authById.set(u.id, {
        email: u.email || null,
        lastSignInAt: u.last_sign_in_at || null,
        createdAt: u.created_at || null,
        bannedUntil,
        isBanned
      });
    }

    const listingCounts = new Map();
    const activeListingsBySeller = new Map();
    const sellerLastListingActivity = new Map();
    for (const row of listingsRes.data || []) {
      const key = row.seller_id;
      const current = listingCounts.get(key) || { total: 0, active: 0, approved: 0, pending: 0, rejected: 0 };
      current.total += 1;
      const st = String(row.status || 'pending').toLowerCase();
      if (st === 'approved') {
        current.approved += 1;
        if (row.is_available !== false) {
          current.active += 1;
          if (!activeListingsBySeller.has(key)) activeListingsBySeller.set(key, []);
          activeListingsBySeller.get(key).push(row);
        }
      } else if (st === 'rejected') {
        current.rejected += 1;
      } else {
        current.pending += 1;
      }
      listingCounts.set(key, current);
      const latest = pickLatestIso(sellerLastListingActivity.get(key), row.updated_at, row.created_at);
      if (latest) sellerLastListingActivity.set(key, latest);
    }

    const buyerOrderCounts = new Map();
    const sellerLastOrderActivity = new Map();
    for (const row of ordersRes.data || []) {
      buyerOrderCounts.set(row.buyer_id, (buyerOrderCounts.get(row.buyer_id) || 0) + 1);
      if (row.seller_id) {
        const latest = pickLatestIso(sellerLastOrderActivity.get(row.seller_id), row.updated_at, row.created_at);
        if (latest) sellerLastOrderActivity.set(row.seller_id, latest);
      }
    }

    const sellers = (sellersRes.data || []).map(row => {
      const authMeta = authById.get(row.id) || {};
      const counts = listingCounts.get(row.id) || { total: 0, active: 0, approved: 0, pending: 0, rejected: 0 };
      const dynamicVehicles = deriveSellerVehiclesFromListings(activeListingsBySeller.get(row.id) || []);
      const lastActivityAt = pickLatestIso(
        authMeta.lastSignInAt,
        sellerLastListingActivity.get(row.id),
        sellerLastOrderActivity.get(row.id),
        row.updated_at,
        row.created_at
      );
      return {
        id: row.id,
        sellerName: row.seller_name || '',
        storeName: row.store_name || '',
        phone: row.phone || '',
        governorate: row.governorate || '',
        area: row.area || '',
        address: row.address || '',
        trackInventory: Boolean(row.track_inventory),
        isVerified: Boolean(row.is_verified),
        isSuspended: Boolean(row.is_suspended || authMeta.isBanned),
        stockedMakes: dynamicVehicles.stockedMakes,
        stockedModels: dynamicVehicles.stockedModels,
        stockedVehicles: dynamicVehicles.stockedVehicles,
        bannedUntil: authMeta.bannedUntil || null,
        email: authMeta.email || null,
        lastSignInAt: authMeta.lastSignInAt || null,
        lastActivityAt,
        listingCount: counts.total,
        activeListings: counts.active,
        approvedListings: counts.approved,
        pendingListings: counts.pending,
        rejectedListings: counts.rejected,
        createdAt: row.created_at || null
      };
    });

    const buyers = (buyersRes.data || []).map(row => {
      const authMeta = authById.get(row.id) || {};
      return {
        id: row.id,
        buyerName: row.buyer_name || '',
        phone: row.phone || '',
        isSuspended: Boolean(row.is_suspended || authMeta.isBanned),
        bannedUntil: authMeta.bannedUntil || null,
        email: authMeta.email || null,
        lastSignInAt: authMeta.lastSignInAt || null,
        orderCount: buyerOrderCounts.get(row.id) || 0,
        createdAt: row.created_at || null
      };
    });

    const admins = (adminsRes.data || []).map(row => ({
      userId: row.user_id,
      email: String(row.email || '').trim().toLowerCase(),
      role: row.role || 'admin',
      createdAt: row.created_at || null
    }));

    res.status(200).json({ sellers, buyers, admins });
  }));

  // POST /api/admin/users/:userId/suspend — bans/unbans user in Supabase Auth + updates profile is_suspended + audit log
  instance.post('/api/admin/users/:userId/suspend', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const userId = String(req.params.userId || '').trim();
    if (!ADMIN_UUID_REGEX.test(userId)) {
      res.status(400).json({ error: 'Invalid user ID format.' });
      return;
    }

    if (typeof req.body?.suspended !== 'boolean') {
      res.status(400).json({ error: 'Field "suspended" must be a boolean.' });
      return;
    }
    const suspended = req.body.suspended;
    const accountRole = String(req.body?.accountType || 'user').trim().toLowerCase();

    if (userId === ctx.claims.uid) {
      res.status(400).json({ error: 'You cannot suspend your own administrator account.' });
      return;
    }

    // Never allow suspending the super administrator
    const targetUserLookup = await adminClient.auth.admin.getUserById(userId);
    const targetEmail = String(targetUserLookup?.data?.user?.email || '').trim().toLowerCase();
    if (targetEmail === SUPER_ADMIN_EMAIL) {
      res.status(403).json({ error: 'The super administrator account cannot be suspended.' });
      return;
    }

    const { error: banError } = await adminClient.auth.admin.updateUserById(userId, {
      ban_duration: suspended ? '876000h' : 'none'
    });
    if (req.timedOut || res.headersSent) return;

    if (banError) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_user_suspend_auth_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        targetUserId: userId,
        message: banError.message || 'Auth update failed'
      }));
      res.status(500).json({ error: 'Failed to update user authentication status.' });
      return;
    }

    // Update profile tables where rows exist (seller_profiles and/or buyer_profiles)
    await Promise.all([
      adminClient.from('seller_profiles').update({ is_suspended: suspended }).eq('id', userId),
      adminClient.from('buyer_profiles').update({ is_suspended: suspended }).eq('id', userId)
    ]);

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: suspended ? 'user.suspend' : 'user.activate',
        targetType: accountRole === 'seller' || accountRole === 'buyer' ? accountRole : 'user',
        targetId: userId,
        details: { suspended, targetEmail: targetEmail || null }
      },
      { logger }
    );

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      userId,
      suspended,
      message: suspended ? 'User account suspended.' : 'User account reactivated.'
    });
  }));

  // POST /api/admin/sellers/:sellerId/verify — admin only: toggle seller_profiles.is_verified + audit log
  instance.post('/api/admin/sellers/:sellerId/verify', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const sellerId = String(req.params.sellerId || '').trim();
    if (!ADMIN_UUID_REGEX.test(sellerId)) {
      res.status(400).json({ error: 'Invalid seller ID format.' });
      return;
    }

    if (typeof req.body?.verified !== 'boolean') {
      res.status(400).json({ error: 'Field "verified" must be a boolean.' });
      return;
    }
    const verified = req.body.verified;

    const { data: existingSeller, error: lookupErr } = await adminClient
      .from('seller_profiles')
      .select('id, store_name, seller_name, is_verified')
      .eq('id', sellerId)
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (lookupErr) {
      res.status(500).json({ error: 'Failed to look up seller profile.' });
      return;
    }
    if (!existingSeller) {
      res.status(404).json({ error: 'Seller profile was not found.' });
      return;
    }

    const { error: updateErr } = await adminClient
      .from('seller_profiles')
      .update({ is_verified: verified, updated_at: new Date().toISOString() })
      .eq('id', sellerId);

    if (req.timedOut || res.headersSent) return;
    if (updateErr) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_seller_verify_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        sellerId,
        message: updateErr.message || 'Verification update failed'
      }));
      res.status(500).json({ error: 'Failed to update seller verification status.' });
      return;
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: verified ? 'seller.verify' : 'seller.unverify',
        targetType: 'seller',
        targetId: sellerId,
        details: {
          storeName: existingSeller.store_name || existingSeller.seller_name || '',
          isVerified: verified
        }
      },
      { logger }
    );

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      sellerId,
      isVerified: verified,
      message: verified
        ? 'Seller verified. Store profile and approved listings are now visible on the marketplace, and new listings auto-approve.'
        : 'Seller verification removed. Store profile and listings are now hidden from the marketplace.'
    });
  }));


  // ---------------------------------------------------------------------------
  // Admin Moderation Queue: pending sellers + pending/recent listings with
  // advisory duplicate/suspicious hints. Hints never auto-act; every decision
  // is an explicit admin action, server-authorized and audit-logged.
  // ---------------------------------------------------------------------------

  // GET /api/admin/moderation-queue — admin only
  instance.get('/api/admin/moderation-queue', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const listingCols = 'id, seller_id, part_name, part_number, make, model, year, category, subcategory, price, quantity, photo_urls, status, is_available, rejection_reason, seller_name, seller_contact, created_at, updated_at';
    const sellerCols = 'id, seller_name, store_name, phone, governorate, area, is_verified, is_suspended, created_at, updated_at';
    const [sellersRes, listingsRes, pendingSellersRes, pendingListingsRes, recentListingsRes] = await Promise.all([
      // Context rows for hint computation (shared phone, duplicates, medians)
      adminClient.from('seller_profiles').select(sellerCols)
        .order('created_at', { ascending: false }).limit(500),
      adminClient.from('listings').select(listingCols)
        .order('created_at', { ascending: false }).limit(5000),
      // Queue rows fetched directly so caps never hide the oldest pending items
      adminClient.from('seller_profiles').select(sellerCols)
        .eq('is_verified', false).eq('is_suspended', false)
        .order('created_at', { ascending: true }).limit(300),
      adminClient.from('listings').select(listingCols)
        .eq('status', 'pending')
        .order('created_at', { ascending: true }).limit(300),
      adminClient.from('listings').select(listingCols)
        .eq('status', 'approved')
        .order('created_at', { ascending: false }).limit(50)
    ]);
    if (req.timedOut || res.headersSent) return;
    if (sellersRes.error || listingsRes.error || pendingSellersRes.error || pendingListingsRes.error || recentListingsRes.error) {
      logger?.error?.(JSON.stringify({
        level: 'error', event: 'admin_moderation_queue_failed',
        timestamp: new Date().toISOString(), requestId: req.requestId || null,
        userId: ctx.claims.uid,
        message: sellersRes.error?.message || listingsRes.error?.message || pendingSellersRes.error?.message || pendingListingsRes.error?.message || recentListingsRes.error?.message || 'query failed'
      }));
      res.status(500).json({ error: 'Failed to load the moderation queue.' });
      return;
    }

    // Merge queue rows into the hint context so capped context queries can
    // never leave a queued item without its hints (e.g. no_photo).
    const mergeById = (...groups) => {
      const byId = new Map();
      for (const group of groups) for (const row of group || []) if (row?.id) byId.set(row.id, row);
      return [...byId.values()];
    };
    const sellers = mergeById(sellersRes.data, pendingSellersRes.data);
    const listings = mergeById(listingsRes.data, pendingListingsRes.data, recentListingsRes.data);
    const { listingHints, sellerHints } = computeModerationHints({ listings, sellers });
    const sellerById = new Map(sellers.map(s => [s.id, s]));
    const listingCountBySeller = new Map();
    for (const l of listings) listingCountBySeller.set(l.seller_id, (listingCountBySeller.get(l.seller_id) || 0) + 1);

    const shapeListing = l => ({
      id: l.id, sellerId: l.seller_id,
      sellerName: sellerById.get(l.seller_id)?.store_name || sellerById.get(l.seller_id)?.seller_name || l.seller_name || '',
      sellerVerified: Boolean(sellerById.get(l.seller_id)?.is_verified),
      partName: l.part_name || '',
      make: l.make || '', model: l.model || '', year: l.year || '',
      category: l.category || '', subcategory: l.subcategory || '',
      price: Number(l.price) || 0, quantity: Number(l.quantity ?? 1),
      photoUrls: Array.isArray(l.photo_urls) ? l.photo_urls.slice(0, 5) : [],
      status: String(l.status || 'pending').toLowerCase(),
      rejectionReason: l.rejection_reason || null,
      createdAt: l.created_at || null,
      hints: listingHints.get(l.id) || []
    });

    const pendingListings = (pendingListingsRes.data || []).map(shapeListing);
    // Recently approved listings for photo/spot review (takedown = reject).
    const recentListings = (recentListingsRes.data || []).map(shapeListing);
    const pendingSellers = (pendingSellersRes.data || []).filter(isPendingSeller).map(s => ({
      id: s.id, sellerName: s.seller_name || '', storeName: s.store_name || '',
      phone: s.phone || '', governorate: s.governorate || '', area: s.area || '',
      listingCount: listingCountBySeller.get(s.id) || 0,
      createdAt: s.created_at || null,
      hints: sellerHints.get(s.id) || []
    }));

    res.status(200).json({
      pendingSellers, pendingListings, recentListings,
      counts: {
        pendingSellers: pendingSellers.length,
        pendingListings: pendingListings.length,
        recentListings: recentListings.length,
        flaggedListings: pendingListings.filter(l => l.hints.length).length,
        flaggedSellers: pendingSellers.filter(s => s.hints.length).length
      }
    });
  }));

  // Shared bulk-decision handler for listings/sellers moderation.
  async function handleModerationDecision(req, res, kind) {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const validated = validateModerationDecision(req.body || {});
    if (!validated.ok) { res.status(400).json({ error: validated.error }); return; }
    const { decision, reason, ids } = validated;
    if (ids.some(id => !ADMIN_UUID_REGEX.test(id))) {
      res.status(400).json({ error: 'Invalid id format.' });
      return;
    }

    const table = kind === 'listings' ? 'listings' : 'seller_profiles';
    const cols = kind === 'listings' ? 'id, seller_id, part_name, status' : 'id, store_name, seller_name, is_verified, is_suspended';
    const { data: rows, error: lookupErr } = await adminClient.from(table).select(cols).in('id', ids);
    if (req.timedOut || res.headersSent) return;
    if (lookupErr) { res.status(500).json({ error: 'Failed to look up records.' }); return; }
    const rowById = new Map((rows || []).map(r => [r.id, r]));

    const results = [];
    const toUpdate = [];
    for (const id of ids) {
      const row = rowById.get(id);
      if (!row) { results.push({ id, ok: false, error: 'Not found.' }); continue; }
      const plan = kind === 'listings'
        ? planListingTransition(row.status, decision, reason)
        : planSellerTransition(row, decision);
      if (!plan.ok) { results.push({ id, ok: false, error: plan.error }); continue; }
      toUpdate.push({ id, patch: plan.patch });
      results.push({ id, ok: true, status: decision });
    }

    if (toUpdate.length) {
      // One patch shape per decision, so a single bulk update covers all rows.
      const { error: updateErr } = await adminClient.from(table)
        .update({ ...toUpdate[0].patch, updated_at: new Date().toISOString() })
        .in('id', toUpdate.map(u => u.id));
      if (req.timedOut || res.headersSent) return;
      if (updateErr) {
        logger?.error?.(JSON.stringify({
          level: 'error', event: 'admin_moderation_update_failed', kind, decision,
          timestamp: new Date().toISOString(), requestId: req.requestId || null,
          userId: ctx.claims.uid, message: updateErr.message || 'update failed'
        }));
        res.status(500).json({ error: 'Failed to apply the moderation decision.' });
        return;
      }
      await writeAdminAuditLog(adminClient, {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: kind === 'listings'
          ? (decision === 'approved' ? 'listing.approve' : 'listing.reject')
          : (decision === 'approved' ? 'seller.approve' : 'seller.reject'),
        targetType: kind === 'listings' ? 'listing' : 'seller',
        targetId: toUpdate.length === 1 ? toUpdate[0].id : `${toUpdate.length}_${kind}`,
        details: { decision, reason: reason || null, count: toUpdate.length, ids: toUpdate.map(u => u.id).slice(0, 100), via: 'moderation-queue' }
      }, { logger });
    }

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      decision,
      updated: toUpdate.length,
      results,
      message: decision === 'approved'
        ? 'تمت الموافقة. / Approved.'
        : 'تم الرفض وتسجيل السبب. / Rejected with reason recorded.'
    });
  }

  // POST /api/admin/moderation/listings — { ids[], decision, reason } admin only
  instance.post('/api/admin/moderation/listings', asyncHandler((req, res) => handleModerationDecision(req, res, 'listings')));
  // POST /api/admin/moderation/sellers — { ids[], decision, reason } admin only.
  // Reject = unverified + suspended (reversible in Sellers tab), reason in audit log.
  instance.post('/api/admin/moderation/sellers', asyncHandler((req, res) => handleModerationDecision(req, res, 'sellers')));

  function isMissingAssignmentColumnError(err) {
    if (!err) return false;
    const code = String(err.code || '');
    const msg = String(err.message || '').toLowerCase();
    return (
      code === '42703' ||
      code === 'PGRST204' ||
      msg.includes('assigned_seller_id') ||
      msg.includes('assigned_at') ||
      msg.includes('seller_response_status') ||
      msg.includes('seller_response_note')
    );
  }

  async function loadFallbackCustomRequestAssignments(adminClient) {
    const assignmentByRequestId = new Map();
    try {
      const { data, error } = await adminClient
        .from('admin_audit_logs')
        .select('action, target_id, details, created_at, admin_id')
        .eq('target_type', 'custom_request')
        .in('action', ['request.assign', 'request.unassign', 'request.seller_response'])
        .order('created_at', { ascending: true })
        .limit(2000);
      if (error || !Array.isArray(data)) return assignmentByRequestId;

      for (const entry of data) {
        const reqId = String(entry?.target_id || '').trim();
        if (!reqId) continue;
        const details = entry?.details && typeof entry.details === 'object' ? entry.details : {};
        if (entry.action === 'request.unassign') {
          assignmentByRequestId.set(reqId, {
            assigned_seller_id: null,
            assigned_at: null,
            assigned_by: null,
            seller_response_status: 'new',
            seller_response_note: null
          });
        } else if (entry.action === 'request.assign') {
          const sellerId = details.sellerId ? String(details.sellerId).trim() : null;
          const prev = assignmentByRequestId.get(reqId);
          const isSameSeller = prev && prev.assigned_seller_id === sellerId;
          assignmentByRequestId.set(reqId, {
            assigned_seller_id: sellerId,
            assigned_at: sellerId ? (details.assignedAt || entry.created_at || null) : null,
            assigned_by: sellerId ? (details.assignedBy || entry.admin_id || null) : null,
            seller_response_status: isSameSeller
              ? (prev.seller_response_status || 'new')
              : String(details.sellerResponseStatus || 'new'),
            seller_response_note: isSameSeller
              ? (prev.seller_response_note ?? null)
              : (details.sellerResponseNote ?? null)
          });
        } else if (entry.action === 'request.seller_response') {
          const prev = assignmentByRequestId.get(reqId);
          const sellerId = details.sellerId ? String(details.sellerId).trim() : (prev?.assigned_seller_id || null);
          if (prev && prev.assigned_seller_id && sellerId && prev.assigned_seller_id !== sellerId) {
            continue;
          }
          assignmentByRequestId.set(reqId, {
            assigned_seller_id: sellerId,
            assigned_at: prev?.assigned_at || details.assignedAt || null,
            assigned_by: prev?.assigned_by || null,
            seller_response_status: String(details.sellerResponseStatus || prev?.seller_response_status || 'new'),
            seller_response_note: details.sellerResponseNote !== undefined
              ? (details.sellerResponseNote || null)
              : (prev?.seller_response_note ?? null)
          });
        }
      }
    } catch {
      // Non-fatal fallback lookup
    }
    return assignmentByRequestId;
  }

  function hydrateCustomRequestWithFallback(row, assignmentMap) {
    if (!row || typeof row !== 'object') return row;
    if (Object.prototype.hasOwnProperty.call(row, 'assigned_seller_id')) {
      return row;
    }
    const fallback = assignmentMap?.get(String(row.id || '').trim());
    return {
      ...row,
      assigned_seller_id: fallback?.assigned_seller_id || null,
      assigned_at: fallback?.assigned_at || null,
      assigned_by: fallback?.assigned_by || null,
      seller_response_status: fallback?.seller_response_status || 'new',
      seller_response_note: fallback?.seller_response_note ?? null
    };
  }

  // GET /api/admin/custom-requests — admin only: list custom requests with durable seller assignment hydration
  instance.get('/api/admin/custom-requests', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const { data, error } = await adminClient
      .from('custom_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500);

    if (req.timedOut || res.headersSent) return;
    if (error) {
      res.status(500).json({ error: 'Failed to load custom requests.' });
      return;
    }

    const rows = Array.isArray(data) ? data : [];
    const needsFallbackHydration = rows.some(r => !Object.prototype.hasOwnProperty.call(r, 'assigned_seller_id'));
    const assignmentMap = needsFallbackHydration
      ? await loadFallbackCustomRequestAssignments(adminClient)
      : null;

    res.status(200).json({
      requests: needsFallbackHydration
        ? rows.map(r => hydrateCustomRequestWithFallback(r, assignmentMap))
        : rows
    });
  }));

  const VALID_ADMIN_CUSTOM_REQUEST_STATUSES = new Set(['pending', 'contacted', 'fulfilled', 'closed']);

  // POST /api/admin/custom-requests/:requestId — admin only: update status and admin notes reliably
  instance.post('/api/admin/custom-requests/:requestId', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const requestId = String(req.params.requestId || '').trim();
    if (!ADMIN_UUID_REGEX.test(requestId)) {
      res.status(400).json({ error: 'Invalid custom request ID format.' });
      return;
    }

    const status = String(req.body?.status || '').trim().toLowerCase();
    if (!VALID_ADMIN_CUSTOM_REQUEST_STATUSES.has(status)) {
      res.status(400).json({ error: 'Invalid custom request status.' });
      return;
    }
    const adminNotes = String(req.body?.adminNotes || '').trim().slice(0, 500) || null;

    const { data: updated, error: updateErr } = await adminClient
      .from('custom_requests')
      .update({ status, admin_notes: adminNotes, updated_at: new Date().toISOString() })
      .eq('id', requestId)
      .select('*')
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (updateErr) {
      res.status(500).json({ error: 'Failed to update custom request.' });
      return;
    }
    if (!updated) {
      res.status(404).json({ error: 'Custom request was not found.' });
      return;
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: 'request.update',
        targetType: 'custom_request',
        targetId: requestId,
        details: { status, hasNotes: Boolean(adminNotes) }
      },
      { logger }
    );

    const needsFallback = !Object.prototype.hasOwnProperty.call(updated, 'assigned_seller_id');
    const assignmentMap = needsFallback ? await loadFallbackCustomRequestAssignments(adminClient) : null;

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      request: needsFallback ? hydrateCustomRequestWithFallback(updated, assignmentMap) : updated
    });
  }));

  // POST /api/admin/custom-requests/:requestId/assign — admin only: assign or unassign a special request to a specific seller
  instance.post('/api/admin/custom-requests/:requestId/assign', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const requestId = String(req.params.requestId || '').trim();
    if (!ADMIN_UUID_REGEX.test(requestId)) {
      res.status(400).json({ error: 'Invalid custom request ID format.' });
      return;
    }

    const rawSellerId = req.body?.sellerId;
    const sellerId = rawSellerId === null || rawSellerId === undefined || String(rawSellerId).trim() === ''
      ? null
      : String(rawSellerId).trim();

    if (sellerId !== null && !ADMIN_UUID_REGEX.test(sellerId)) {
      res.status(400).json({ error: 'Invalid seller ID format.' });
      return;
    }

    let useAuditFallback = false;
    let existingRequest = null;

    const { data: primaryRequest, error: reqLookupErr } = await adminClient
      .from('custom_requests')
      .select('id, car_details, part_description, vin, status, assigned_seller_id')
      .eq('id', requestId)
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (reqLookupErr) {
      if (isMissingAssignmentColumnError(reqLookupErr)) {
        useAuditFallback = true;
        const { data: baseRequest, error: baseErr } = await adminClient
          .from('custom_requests')
          .select('*')
          .eq('id', requestId)
          .maybeSingle();
        if (req.timedOut || res.headersSent) return;
        if (baseErr) {
          res.status(500).json({ error: 'Failed to look up custom request.' });
          return;
        }
        existingRequest = baseRequest;
      } else {
        res.status(500).json({ error: 'Failed to look up custom request.' });
        return;
      }
    } else {
      existingRequest = primaryRequest;
    }

    if (!existingRequest) {
      res.status(404).json({ error: 'Custom request was not found.' });
      return;
    }

    let targetSeller = null;
    if (sellerId) {
      const { data: sellerRow, error: sellerLookupErr } = await adminClient
        .from('seller_profiles')
        .select('id, store_name, seller_name, phone, is_suspended')
        .eq('id', sellerId)
        .maybeSingle();

      if (req.timedOut || res.headersSent) return;
      if (sellerLookupErr) {
        res.status(500).json({ error: 'Failed to look up target seller.' });
        return;
      }
      if (!sellerRow) {
        res.status(404).json({ error: 'Target seller profile was not found.' });
        return;
      }
      if (sellerRow.is_suspended) {
        res.status(400).json({ error: 'Cannot assign a custom request to a suspended seller.' });
        return;
      }
      targetSeller = sellerRow;
    }

    const nowIso = new Date().toISOString();
    let updatedRequest = null;

    if (!useAuditFallback) {
      const isReassignment = existingRequest.assigned_seller_id !== sellerId;
      const updatePayload = {
        assigned_seller_id: sellerId,
        assigned_at: sellerId ? nowIso : null,
        assigned_by: sellerId ? ctx.claims.uid : null,
        updated_at: nowIso
      };
      if (isReassignment) {
        updatePayload.seller_response_status = 'new';
        updatePayload.seller_response_note = null;
      }

      const { data: nativeUpdated, error: updateErr } = await adminClient
        .from('custom_requests')
        .update(updatePayload)
        .eq('id', requestId)
        .select('*')
        .single();

      if (req.timedOut || res.headersSent) return;
      if (updateErr) {
        if (isMissingAssignmentColumnError(updateErr)) {
          useAuditFallback = true;
        } else {
          logger?.error?.(JSON.stringify({
            level: 'error',
            event: 'admin_custom_request_assign_failed',
            timestamp: nowIso,
            requestId: req.requestId || null,
            userId: ctx.claims.uid,
            customRequestId: requestId,
            sellerId,
            message: updateErr.message || 'Assignment update failed'
          }));
          res.status(500).json({ error: 'Failed to assign custom request.' });
          return;
        }
      } else {
        updatedRequest = nativeUpdated;
      }
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: sellerId ? 'request.assign' : 'request.unassign',
        targetType: 'custom_request',
        targetId: requestId,
        details: {
          sellerId,
          assignedAt: sellerId ? nowIso : null,
          assignedBy: sellerId ? ctx.claims.uid : null,
          sellerResponseStatus: 'new',
          sellerResponseNote: null,
          storeName: targetSeller ? (targetSeller.store_name || targetSeller.seller_name || '') : '',
          carDetails: existingRequest.car_details || ''
        }
      },
      { logger }
    );

    if (useAuditFallback) {
      updatedRequest = {
        ...existingRequest,
        assigned_seller_id: sellerId,
        assigned_at: sellerId ? nowIso : null,
        assigned_by: sellerId ? ctx.claims.uid : null,
        seller_response_status: 'new',
        seller_response_note: null,
        updated_at: nowIso
      };
    }

    let sellerWhatsAppUrl = '';
    let whatsappNotification = null;
    if (sellerId && targetSeller) {
      const sellerPhone = await resolveSellerPhoneFromAuth(adminClient, sellerId, targetSeller.phone || '');
      const siteOrigin = resolveSiteOrigin(req, env);
      const sellerDashUrl = `${siteOrigin}/seller_dashboard#requests`;
      const customReqLines = [
        '🔔 *طلب قطعة خاص جديد مُعيّن لك - سوق الأصلي*',
        existingRequest.car_details ? `السيارة: ${existingRequest.car_details}` : '',
        existingRequest.part_description ? `القطعة المطلوبة: ${existingRequest.part_description}` : '',
        existingRequest.vin ? `رقم الشاسيه (VIN): ${existingRequest.vin}` : '',
        '',
        'افتح لوحة التاجر للرد بتوفر القطعة والسعر:',
        sellerDashUrl
      ].filter(Boolean);
      const customReqMessage = customReqLines.join('\n');
      const toDigits = resolveWhatsAppRecipientDigits(sellerPhone);
      sellerWhatsAppUrl = toDigits
        ? `https://wa.me/${toDigits}?text=${encodeURIComponent(customReqMessage)}`
        : `https://wa.me/?text=${encodeURIComponent(customReqMessage)}`;

      whatsappNotification = await dispatchSellerWhatsAppIfConfigured({
        sellerPhone,
        customMessage: customReqMessage,
        whatsappShareUrl: sellerWhatsAppUrl,
        event: 'seller_custom_request_assigned',
        order: {
          id: requestId,
          orderNumber: `REQ-${requestId.replace(/-/g, '').slice(0, 6).toUpperCase()}`,
          partName: existingRequest.part_description || '',
          listingMake: existingRequest.car_details || ''
        },
        templateParams: [
          `REQ-${requestId.replace(/-/g, '').slice(0, 6).toUpperCase()}`,
          existingRequest.part_description || 'قطعة غيار مطلوبة',
          existingRequest.car_details || 'غير محدد',
          'حسب الطلب',
          sellerDashUrl
        ]
      });
    }

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      request: updatedRequest,
      assignedSeller: targetSeller
        ? {
            id: targetSeller.id,
            storeName: targetSeller.store_name || '',
            sellerName: targetSeller.seller_name || ''
          }
        : null,
      ...(sellerId ? { sellerWhatsAppUrl, whatsappNotification } : {})
    });
  }));

  const VALID_SELLER_CUSTOM_REQUEST_RESPONSES = new Set([
    'new',
    'reviewing',
    'available',
    'unavailable',
    'fulfilled'
  ]);

  async function authenticateSellerApiRequest(req, res) {
    res.set('Cache-Control', 'no-store');
    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    const token = authHeader.slice(7).trim();
    let claims;
    try {
      claims = await verifyIdToken(token, { env, signal: req.abortSignal });
    } catch (authErr) {
      if (req.timedOut || res.headersSent) return null;
      res.status(authErr?.status || 401).json({ error: authErr?.message || 'Invalid authentication token.' });
      return null;
    }
    if (req.timedOut || res.headersSent) return null;
    if (!claims?.uid || claims.isAnonymous || !ADMIN_UUID_REGEX.test(claims.uid)) {
      res.status(403).json({ error: 'Authenticated seller account is required.' });
      return null;
    }
    req.userId = claims.uid;
    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(503).json({ error: 'Server database client is not configured.' });
      return null;
    }
    return { claims, adminClient };
  }

  // GET /api/seller/custom-requests — authenticated seller: fetch custom requests assigned to this seller
  instance.get('/api/seller/custom-requests', asyncHandler(async (req, res) => {
    const ctx = await authenticateSellerApiRequest(req, res);
    if (!ctx) return;

    const { data, error } = await ctx.adminClient
      .from('custom_requests')
      .select('id, user_id, car_details, vin, part_description, whatsapp_phone, requester_name, status, source, assigned_seller_id, assigned_at, assigned_by, seller_response_status, seller_response_note, created_at, updated_at')
      .eq('assigned_seller_id', ctx.claims.uid)
      .order('assigned_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(200);

    if (req.timedOut || res.headersSent) return;
    if (error) {
      if (isMissingAssignmentColumnError(error)) {
        const assignmentMap = await loadFallbackCustomRequestAssignments(ctx.adminClient);
        const assignedIds = [];
        for (const [reqId, meta] of assignmentMap.entries()) {
          if (meta?.assigned_seller_id === ctx.claims.uid) {
            assignedIds.push(reqId);
          }
        }
        if (assignedIds.length === 0) {
          res.status(200).json({ requests: [], schemaPending: false });
          return;
        }
        const { data: fallbackRows, error: fallbackErr } = await ctx.adminClient
          .from('custom_requests')
          .select('*')
          .in('id', assignedIds)
          .order('created_at', { ascending: false })
          .limit(200);
        if (req.timedOut || res.headersSent) return;
        if (fallbackErr) {
          res.status(500).json({ error: 'Failed to load assigned custom requests.' });
          return;
        }
        const hydrated = (Array.isArray(fallbackRows) ? fallbackRows : [])
          .map(row => hydrateCustomRequestWithFallback(row, assignmentMap))
          .sort((a, b) => Date.parse(b.assigned_at || b.created_at || '') - Date.parse(a.assigned_at || a.created_at || ''));
        res.status(200).json({ requests: hydrated, schemaPending: false });
        return;
      }
      res.status(500).json({ error: 'Failed to load assigned custom requests.' });
      return;
    }

    res.status(200).json({ requests: Array.isArray(data) ? data : [], schemaPending: false });
  }));

  // POST /api/seller/custom-requests/:requestId/respond — authenticated assigned seller: update response status & note
  instance.post('/api/seller/custom-requests/:requestId/respond', asyncHandler(async (req, res) => {
    const ctx = await authenticateSellerApiRequest(req, res);
    if (!ctx) return;

    const requestId = String(req.params.requestId || '').trim();
    if (!ADMIN_UUID_REGEX.test(requestId)) {
      res.status(400).json({ error: 'Invalid custom request ID format.' });
      return;
    }

    const responseStatus = String(req.body?.responseStatus || '').trim().toLowerCase();
    if (!VALID_SELLER_CUSTOM_REQUEST_RESPONSES.has(responseStatus)) {
      res.status(400).json({ error: 'Invalid response status.' });
      return;
    }

    const hasNote = req.body?.responseNote !== undefined;
    const responseNote = hasNote ? String(req.body.responseNote || '').trim().slice(0, 500) : undefined;
    const nowIso = new Date().toISOString();

    const patch = {
      seller_response_status: responseStatus,
      updated_at: nowIso
    };
    if (hasNote) {
      patch.seller_response_note = responseNote || null;
    }
    if (responseStatus === 'available') {
      patch.status = 'contacted';
    } else if (responseStatus === 'fulfilled') {
      patch.status = 'fulfilled';
    }

    const { data, error } = await ctx.adminClient
      .from('custom_requests')
      .update(patch)
      .eq('id', requestId)
      .eq('assigned_seller_id', ctx.claims.uid)
      .select('id, user_id, car_details, vin, part_description, whatsapp_phone, requester_name, status, source, assigned_seller_id, assigned_at, assigned_by, seller_response_status, seller_response_note, created_at, updated_at')
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (error) {
      if (isMissingAssignmentColumnError(error)) {
        const assignmentMap = await loadFallbackCustomRequestAssignments(ctx.adminClient);
        const currentAssignment = assignmentMap.get(requestId);
        if (!currentAssignment || currentAssignment.assigned_seller_id !== ctx.claims.uid) {
          res.status(404).json({ error: 'Assigned custom request was not found.' });
          return;
        }
        const statusPatch = { updated_at: nowIso };
        if (responseStatus === 'available') statusPatch.status = 'contacted';
        else if (responseStatus === 'fulfilled') statusPatch.status = 'fulfilled';

        const { data: baseRow, error: baseUpdateErr } = await ctx.adminClient
          .from('custom_requests')
          .update(statusPatch)
          .eq('id', requestId)
          .select('*')
          .maybeSingle();
        if (req.timedOut || res.headersSent) return;
        if (baseUpdateErr || !baseRow) {
          res.status(500).json({ error: 'Failed to update custom request response.' });
          return;
        }

        await writeAdminAuditLog(
          ctx.adminClient,
          {
            adminId: ctx.claims.uid,
            adminEmail: String(ctx.claims.email || ''),
            action: 'request.seller_response',
            targetType: 'custom_request',
            targetId: requestId,
            details: {
              sellerId: ctx.claims.uid,
              assignedAt: currentAssignment.assigned_at || null,
              sellerResponseStatus: responseStatus,
              sellerResponseNote: hasNote ? (responseNote || null) : (currentAssignment.seller_response_note ?? null),
              respondedAt: nowIso
            }
          },
          { logger }
        );

        res.status(200).json({
          request: {
            ...baseRow,
            assigned_seller_id: ctx.claims.uid,
            assigned_at: currentAssignment.assigned_at || null,
            assigned_by: currentAssignment.assigned_by || null,
            seller_response_status: responseStatus,
            seller_response_note: hasNote ? (responseNote || null) : (currentAssignment.seller_response_note ?? null)
          }
        });
        return;
      }
      res.status(500).json({ error: 'Failed to update custom request response.' });
      return;
    }
    if (!data) {
      res.status(404).json({ error: 'Assigned custom request was not found.' });
      return;
    }

    res.status(200).json({ request: data });
  }));

  // ---------------------------------------------------------------------------
  // Seller Warranty / Part Insurance Settings & Bulk Apply APIs
  // ---------------------------------------------------------------------------
  const CANONICAL_PRODUCT_CATEGORIES = Object.keys(PRODUCT_CATEGORIES);
  const ALLOWED_WARRANTY_CATEGORIES = [...new Set([...CANONICAL_PRODUCT_CATEGORIES, ...Object.keys(LEGACY_CATEGORY_TO_CANONICAL)])];
  const SELLER_WARRANTY_FALLBACK_TARGET = 'seller_warranty_settings';

  function isMissingWarrantyColumnsError(error) {
    const code = String(error?.code || '').trim();
    const message = String(error?.message || '').toLowerCase();
    return code === '42703' || code === 'PGRST204'
      || message.includes('default_warranty_days')
      || message.includes('category_warranty_days');
  }

  async function loadSellerWarrantyPolicy(adminClient, sellerId) {
    try {
      const { data, error } = await adminClient
        .from('seller_profiles')
        .select('default_warranty_days, category_warranty_days')
        .eq('id', sellerId)
        .maybeSingle();

      if (!error && data) {
        return normalizeSellerWarrantyPolicy(data, ALLOWED_WARRANTY_CATEGORIES);
      }
      if (error && !isMissingWarrantyColumnsError(error)) {
        return normalizeSellerWarrantyPolicy({}, ALLOWED_WARRANTY_CATEGORIES);
      }
    } catch {
      // Fall through to durable audit-log fallback if schema migration 013 is not applied yet
    }

    try {
      const { data: logs, error: logErr } = await adminClient
        .from('admin_audit_logs')
        .select('details, created_at')
        .eq('target_type', SELLER_WARRANTY_FALLBACK_TARGET)
        .eq('target_id', sellerId)
        .eq('action', 'seller.warranty_settings.update')
        .order('created_at', { ascending: false })
        .limit(1);

      if (!logErr && Array.isArray(logs) && logs.length > 0 && logs[0]?.details) {
        return normalizeSellerWarrantyPolicy(logs[0].details, ALLOWED_WARRANTY_CATEGORIES);
      }
    } catch {
      // Ignore fallback read failure and return defaults
    }

    return normalizeSellerWarrantyPolicy({}, ALLOWED_WARRANTY_CATEGORIES);
  }

  async function saveSellerWarrantyPolicyRecord(adminClient, claims, policy) {
    const cleanPolicy = normalizeSellerWarrantyPolicy(policy, ALLOWED_WARRANTY_CATEGORIES);
    let savedToProfile = false;
    try {
      const { error } = await adminClient
        .from('seller_profiles')
        .update({
          default_warranty_days: cleanPolicy.defaultWarrantyDays,
          category_warranty_days: cleanPolicy.categoryWarrantyDays,
          updated_at: new Date().toISOString()
        })
        .eq('id', claims.uid);

      if (!error) {
        savedToProfile = true;
      } else if (!isMissingWarrantyColumnsError(error)) {
        throw error;
      }
    } catch (err) {
      if (!isMissingWarrantyColumnsError(err)) {
        throw err;
      }
    }

    if (!savedToProfile) {
      await writeAdminAuditLog(
        adminClient,
        {
          adminId: claims.uid,
          adminEmail: String(claims.email || ''),
          action: 'seller.warranty_settings.update',
          targetType: SELLER_WARRANTY_FALLBACK_TARGET,
          targetId: claims.uid,
          details: cleanPolicy
        },
        { logger }
      );
    }

    return cleanPolicy;
  }

  // GET /api/seller/warranty-settings — authenticated seller: load own warranty policy
  instance.get('/api/seller/warranty-settings', asyncHandler(async (req, res) => {
    const ctx = await authenticateSellerApiRequest(req, res);
    if (!ctx) return;

    const policy = await loadSellerWarrantyPolicy(ctx.adminClient, ctx.claims.uid);
    if (req.timedOut || res.headersSent) return;
    res.status(200).json(policy);
  }));

  // PUT /api/seller/warranty-settings — authenticated seller: save default + per-category warranty days
  instance.put('/api/seller/warranty-settings', asyncHandler(async (req, res) => {
    const ctx = await authenticateSellerApiRequest(req, res);
    if (!ctx) return;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const defaultCheck = validateWarrantyDays(body.defaultWarrantyDays);
    if (!defaultCheck.ok) {
      res.status(400).json({ error: defaultCheck.error });
      return;
    }

    const rawCatMap = body.categoryWarrantyDays;
    if (rawCatMap !== undefined && (typeof rawCatMap !== 'object' || rawCatMap === null || Array.isArray(rawCatMap))) {
      res.status(400).json({ error: 'تنسيق إعدادات الضمان حسب التصنيف غير صالح.' });
      return;
    }

    const categoryWarrantyDays = {};
    if (rawCatMap && typeof rawCatMap === 'object') {
      const allowedSet = new Set(ALLOWED_WARRANTY_CATEGORIES);
      for (const [rawCat, rawDays] of Object.entries(rawCatMap)) {
        const cat = String(rawCat || '').trim();
        if (!cat || !allowedSet.has(cat)) {
          res.status(400).json({ error: `التصنيف "${cat}" غير معروف.` });
          return;
        }
        const check = validateWarrantyDays(rawDays);
        if (!check.ok) {
          res.status(400).json({ error: `${cat}: ${check.error}` });
          return;
        }
        categoryWarrantyDays[cat] = check.days;
      }
    }

    const saved = await saveSellerWarrantyPolicyRecord(ctx.adminClient, ctx.claims, {
      defaultWarrantyDays: defaultCheck.days,
      categoryWarrantyDays
    });
    if (req.timedOut || res.headersSent) return;
    res.status(200).json(saved);
  }));

  // POST /api/seller/warranty-settings/apply — authenticated seller: bulk-apply warranty days to existing listings
  instance.post('/api/seller/warranty-settings/apply', asyncHandler(async (req, res) => {
    const ctx = await authenticateSellerApiRequest(req, res);
    if (!ctx) return;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const scope = String(body.scope || '').trim().toLowerCase();
    if (scope !== 'all' && scope !== 'category') {
      res.status(400).json({ error: 'يرجى تحديد نطاق التطبيق ("all" أو "category").' });
      return;
    }

    const daysCheck = validateWarrantyDays(body.days);
    if (!daysCheck.ok) {
      res.status(400).json({ error: daysCheck.error });
      return;
    }

    const nowIso = new Date().toISOString();

    if (scope === 'category') {
      const category = String(body.category || '').trim();
      if (!category || !ALLOWED_WARRANTY_CATEGORIES.includes(category)) {
        res.status(400).json({ error: 'يرجى اختيار تصنيف منتجات صحيح.' });
        return;
      }

      const { data: updatedRows, error } = await ctx.adminClient
        .from('listings')
        .update({
          warranty_days: daysCheck.days,
          return_terms: formatWarrantyLabel(daysCheck.days, 'ar'),
          updated_at: nowIso
        })
        .eq('seller_id', ctx.claims.uid)
        .eq('category', category)
        .select('id');

      if (req.timedOut || res.headersSent) return;
      if (error) {
        res.status(500).json({ error: 'تعذر تحديث مدة الضمان لقطع هذا التصنيف.' });
        return;
      }

      res.status(200).json({
        scope: 'category',
        category,
        warrantyDays: daysCheck.days,
        updatedCount: Array.isArray(updatedRows) ? updatedRows.length : 0
      });
      return;
    }

    // scope === 'all'
    const useCategoryOverrides = Boolean(body.useCategoryOverrides);
    const categoryOverrides = useCategoryOverrides
      ? normalizeCategoryWarrantyMap(body.categoryWarrantyDays, ALLOWED_WARRANTY_CATEGORIES)
      : {};

    const { data: sellerListings, error: fetchErr } = await ctx.adminClient
      .from('listings')
      .select('id, category')
      .eq('seller_id', ctx.claims.uid);

    if (req.timedOut || res.headersSent) return;
    if (fetchErr) {
      res.status(500).json({ error: 'تعذر تحميل منتجاتك لتحديث مدة الضمان.' });
      return;
    }

    const rows = Array.isArray(sellerListings) ? sellerListings : [];
    if (rows.length === 0) {
      res.status(200).json({
        scope: 'all',
        category: null,
        warrantyDays: daysCheck.days,
        updatedCount: 0
      });
      return;
    }

    // Group listing IDs by resolved target warranty days so we perform minimal batched updates
    const policyForApply = {
      defaultWarrantyDays: daysCheck.days,
      categoryWarrantyDays: categoryOverrides
    };
    const idsByDays = new Map();
    for (const row of rows) {
      const targetDays = useCategoryOverrides
        ? resolveSellerWarrantyDaysForCategory(policyForApply, row.category)
        : daysCheck.days;
      if (!idsByDays.has(targetDays)) idsByDays.set(targetDays, []);
      idsByDays.get(targetDays).push(row.id);
    }

    let totalUpdated = 0;
    for (const [targetDays, ids] of idsByDays.entries()) {
      const { data: updatedBatch, error: batchErr } = await ctx.adminClient
        .from('listings')
        .update({
          warranty_days: targetDays,
          return_terms: formatWarrantyLabel(targetDays, 'ar'),
          updated_at: nowIso
        })
        .eq('seller_id', ctx.claims.uid)
        .in('id', ids)
        .select('id');

      if (req.timedOut || res.headersSent) return;
      if (batchErr) {
        res.status(500).json({ error: 'تعذر تحديث مدة الضمان لبعض المنتجات.' });
        return;
      }
      totalUpdated += Array.isArray(updatedBatch) ? updatedBatch.length : 0;
    }

    res.status(200).json({
      scope: 'all',
      category: null,
      warrantyDays: daysCheck.days,
      useCategoryOverrides,
      updatedCount: totalUpdated
    });
  }));

  // POST /api/admin/team — super_admin only: grant or revoke admin access in public.admins + audit log
  instance.post('/api/admin/team', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true, requireSuperAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const action = String(req.body?.action || '').trim().toLowerCase();
    const email = String(req.body?.email || '').trim().toLowerCase();

    if (action !== 'add' && action !== 'remove') {
      res.status(400).json({ error: 'Action must be either "add" or "remove".' });
      return;
    }
    if (!ADMIN_EMAIL_REGEX.test(email) || email.length > 254) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (email === SUPER_ADMIN_EMAIL) {
      res.status(400).json({ error: 'The primary super administrator cannot be modified here.' });
      return;
    }

    if (action === 'add') {
      const { data: usersData, error: listErr } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (listErr) {
        res.status(500).json({ error: 'Failed to look up user accounts.' });
        return;
      }
      const matchedUser = (usersData?.users || []).find(
        u => String(u.email || '').trim().toLowerCase() === email
      );
      if (!matchedUser?.id) {
        res.status(404).json({
          error: 'No registered account found for that email. Ask the user to sign in once first.'
        });
        return;
      }

      const { data: inserted, error: upsertErr } = await adminClient
        .from('admins')
        .upsert(
          { user_id: matchedUser.id, email, role: 'admin' },
          { onConflict: 'user_id' }
        )
        .select('user_id, email, role, created_at')
        .single();

      if (upsertErr) {
        logger?.error?.(JSON.stringify({
          level: 'error',
          event: 'admin_team_grant_failed',
          timestamp: new Date().toISOString(),
          requestId: req.requestId || null,
          userId: ctx.claims.uid,
          message: upsertErr.message || 'Upsert failed'
        }));
        res.status(500).json({ error: 'Failed to grant administrator privileges.' });
        return;
      }

      await writeAdminAuditLog(
        adminClient,
        {
          adminId: ctx.claims.uid,
          adminEmail: ctx.access.email,
          action: 'admin.grant',
          targetType: 'admin',
          targetId: matchedUser.id,
          details: { email, role: 'admin' }
        },
        { logger }
      );

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        action: 'add',
        admin: {
          userId: inserted?.user_id || matchedUser.id,
          email: inserted?.email || email,
          role: inserted?.role || 'admin',
          createdAt: inserted?.created_at || new Date().toISOString()
        }
      });
      return;
    }

    // action === 'remove'
    const { data: existingRows, error: findErr } = await adminClient
      .from('admins')
      .select('user_id, email')
      .eq('email', email)
      .limit(1);

    if (findErr) {
      res.status(500).json({ error: 'Failed to query admin team.' });
      return;
    }
    const existing = existingRows?.[0];
    if (!existing) {
      res.status(404).json({ error: 'That email is not currently in the admin team.' });
      return;
    }

    const { error: deleteErr } = await adminClient
      .from('admins')
      .delete()
      .eq('user_id', existing.user_id);

    if (deleteErr) {
      res.status(500).json({ error: 'Failed to remove administrator.' });
      return;
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: 'admin.revoke',
        targetType: 'admin',
        targetId: existing.user_id,
        details: { email }
      },
      { logger }
    );

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({ action: 'remove', email, userId: existing.user_id });
  }));

  function buildSellerListingRow(validatedListing, sellerProfile) {
    const sellerLocation = [sellerProfile.governorate, sellerProfile.area].filter(Boolean).join(' - ')
      || sellerProfile.address
      || '';
    const nowIso = new Date().toISOString();
    return {
      ...validatedListing,
      seller_id: sellerProfile.id,
      seller_profile_id: sellerProfile.id,
      seller_name: String(sellerProfile.store_name || sellerProfile.seller_name || 'Seller').trim().slice(0, 200),
      seller_contact: String(sellerProfile.phone || '').trim().slice(0, 60),
      seller_location: String(sellerLocation).trim().slice(0, 200),
      track_inventory: Boolean(sellerProfile.track_inventory),
      reserved_quantity: 0,
      rejection_reason: null,
      created_at: nowIso,
      updated_at: nowIso
    };
  }

  // POST /api/admin/listings — super_admin only: create a single product on behalf of a target seller
  instance.post('/api/admin/listings', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true, requireSuperAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const sellerId = String(req.body?.sellerId || '').trim();
    if (!ADMIN_UUID_REGEX.test(sellerId)) {
      res.status(400).json({ error: 'Please select a valid seller account.' });
      return;
    }

    const { data: sellerProfile, error: sellerErr } = await adminClient
      .from('seller_profiles')
      .select('id, seller_name, store_name, phone, governorate, area, address, track_inventory, is_suspended')
      .eq('id', sellerId)
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (sellerErr) {
      res.status(500).json({ error: 'Failed to look up target seller profile.' });
      return;
    }
    if (!sellerProfile) {
      res.status(404).json({ error: 'Target seller profile was not found.' });
      return;
    }

    const defaultStatus = String(req.body?.status || 'approved').trim().toLowerCase() === 'pending'
      ? 'pending'
      : 'approved';
    const validated = validateAdminListingDraft(req.body || {}, { defaultStatus });
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const rowPayload = buildSellerListingRow(validated.listing, sellerProfile);
    let { data: created, error: insertErr } = await adminClient
      .from('listings')
      .insert(rowPayload)
      .select('*')
      .single();
    if (insertErr && (insertErr.code === '42703' || insertErr.code === 'PGRST204')) {
      const msg = String(insertErr.message || '').toLowerCase();
      if (msg.includes('position') || msg.includes('engine_cc')) {
        const compatPayload = { ...rowPayload };
        if (msg.includes('position')) delete compatPayload.position;
        if (msg.includes('engine_cc')) delete compatPayload.engine_cc;
        ({ data: created, error: insertErr } = await adminClient
          .from('listings')
          .insert(compatPayload)
          .select('*')
          .single());
        if (insertErr && (insertErr.code === '42703' || insertErr.code === 'PGRST204')) {
          const fallbackPayload = { ...compatPayload };
          delete fallbackPayload.position;
          delete fallbackPayload.engine_cc;
          ({ data: created, error: insertErr } = await adminClient
            .from('listings')
            .insert(fallbackPayload)
            .select('*')
            .single());
        }
      }
    }

    if (req.timedOut || res.headersSent) return;
    if (insertErr) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_listing_create_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        sellerId,
        code: insertErr.code || null,
        message: insertErr.message || 'Insert failed'
      }));
      res.status(500).json({ error: 'Failed to create listing on behalf of the seller.' });
      return;
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: 'listing.admin_create',
        targetType: 'listing',
        targetId: String(created?.id || sellerId),
        details: {
          sellerId,
          storeName: sellerProfile.store_name || sellerProfile.seller_name || '',
          partName: rowPayload.part_name,
          status: rowPayload.status,
          price: rowPayload.price
        }
      },
      { logger }
    );

    if (req.timedOut || res.headersSent) return;
    res.status(201).json({ listing: created || rowPayload });
  }));

  // POST /api/admin/listings/bulk — super_admin only: bulk import up to 500 products on behalf of a target seller
  instance.post('/api/admin/listings/bulk', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true, requireSuperAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const sellerId = String(req.body?.sellerId || '').trim();
    if (!ADMIN_UUID_REGEX.test(sellerId)) {
      res.status(400).json({ error: 'Please select a valid seller account.' });
      return;
    }

    const rawItems = Array.isArray(req.body?.items) ? req.body.items : null;
    if (!rawItems || rawItems.length === 0) {
      res.status(400).json({ error: 'Provide at least one product item to import.' });
      return;
    }
    if (rawItems.length > ADMIN_MAX_BULK_ITEMS) {
      res.status(400).json({ error: `A maximum of ${ADMIN_MAX_BULK_ITEMS} products can be imported per batch.` });
      return;
    }

    const { data: sellerProfile, error: sellerErr } = await adminClient
      .from('seller_profiles')
      .select('id, seller_name, store_name, phone, governorate, area, address, track_inventory, is_suspended')
      .eq('id', sellerId)
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (sellerErr) {
      res.status(500).json({ error: 'Failed to look up target seller profile.' });
      return;
    }
    if (!sellerProfile) {
      res.status(404).json({ error: 'Target seller profile was not found.' });
      return;
    }

    const defaultStatus = String(req.body?.status || 'approved').trim().toLowerCase() === 'pending'
      ? 'pending'
      : 'approved';

    const validRows = [];
    const errors = [];
    rawItems.forEach((rawItem, idx) => {
      const validated = validateAdminListingDraft(rawItem, { defaultStatus });
      if (!validated.ok) {
        errors.push({ index: idx, rowNumber: idx + 1, error: validated.error });
      } else {
        validRows.push(buildSellerListingRow(validated.listing, sellerProfile));
      }
    });

    if (validRows.length === 0) {
      res.status(400).json({
        error: 'None of the submitted rows passed validation.',
        importedCount: 0,
        skippedCount: errors.length,
        errors: errors.slice(0, 50)
      });
      return;
    }

    const CHUNK_SIZE = 100;
    const insertedListings = [];
    for (let offset = 0; offset < validRows.length; offset += CHUNK_SIZE) {
      const chunk = validRows.slice(offset, offset + CHUNK_SIZE);
      let { data: chunkData, error: chunkErr } = await adminClient
        .from('listings')
        .insert(chunk)
        .select('*');
      if (chunkErr && (chunkErr.code === '42703' || chunkErr.code === 'PGRST204')) {
        const msg = String(chunkErr.message || '').toLowerCase();
        if (msg.includes('position') || msg.includes('engine_cc')) {
          const compatChunk = chunk.map((item) => {
            const copy = { ...item };
            if (msg.includes('position')) delete copy.position;
            if (msg.includes('engine_cc')) delete copy.engine_cc;
            return copy;
          });
          ({ data: chunkData, error: chunkErr } = await adminClient
            .from('listings')
            .insert(compatChunk)
            .select('*'));
          if (chunkErr && (chunkErr.code === '42703' || chunkErr.code === 'PGRST204')) {
            const fallbackChunk = compatChunk.map(({ position: _p, engine_cc: _c, ...rest }) => rest);
            ({ data: chunkData, error: chunkErr } = await adminClient
              .from('listings')
              .insert(fallbackChunk)
              .select('*'));
          }
        }
      }

      if (req.timedOut || res.headersSent) return;
      if (chunkErr) {
        logger?.error?.(JSON.stringify({
          level: 'error',
          event: 'admin_listing_bulk_insert_failed',
          timestamp: new Date().toISOString(),
          requestId: req.requestId || null,
          userId: ctx.claims.uid,
          sellerId,
          offset,
          chunkSize: chunk.length,
          code: chunkErr.code || null,
          message: chunkErr.message || 'Bulk insert failed'
        }));
        res.status(500).json({
          error: 'Bulk product import failed partway through.',
          importedCount: insertedListings.length,
          errors: errors.slice(0, 50)
        });
        return;
      }
      if (Array.isArray(chunkData)) {
        insertedListings.push(...chunkData);
      } else {
        insertedListings.push(...chunk);
      }
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: 'listing.admin_bulk_import',
        targetType: 'seller',
        targetId: sellerId,
        details: {
          sellerId,
          storeName: sellerProfile.store_name || sellerProfile.seller_name || '',
          importedCount: insertedListings.length,
          skippedCount: errors.length,
          status: defaultStatus
        }
      },
      { logger }
    );

    if (req.timedOut || res.headersSent) return;
    res.status(201).json({
      importedCount: insertedListings.length,
      skippedCount: errors.length,
      errors: errors.slice(0, 50),
      listings: insertedListings
    });
  }));

  // DELETE /api/admin/listings/:listingId — removes photos from listing-photos bucket, deletes row, logs audit entry
  instance.delete('/api/admin/listings/:listingId', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const listingId = String(req.params.listingId || '').trim();
    if (!ADMIN_UUID_REGEX.test(listingId)) {
      res.status(400).json({ error: 'Invalid listing ID format.' });
      return;
    }

    const { data: listing, error: fetchErr } = await adminClient
      .from('listings')
      .select('id, part_name, seller_id, photo_urls')
      .eq('id', listingId)
      .maybeSingle();

    if (fetchErr) {
      res.status(500).json({ error: 'Failed to look up listing.' });
      return;
    }
    if (!listing) {
      res.status(404).json({ error: 'Listing not found.' });
      return;
    }

    const { error: deleteErr } = await adminClient
      .from('listings')
      .delete()
      .eq('id', listingId);

    if (deleteErr) {
      if (deleteErr.code === '23503') {
        res.status(409).json({
          error: 'Cannot delete this listing because it has linked orders. Reject or disable it instead.'
        });
        return;
      }
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_listing_delete_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        listingId,
        code: deleteErr.code || null,
        message: deleteErr.message || 'Delete failed'
      }));
      res.status(500).json({ error: 'Failed to delete listing.' });
      return;
    }

    // Best-effort storage photo cleanup after database row deletion succeeds
    const storagePaths = extractListingPhotoStoragePaths(listing.photo_urls, LISTING_PHOTOS_BUCKET);
    let removedPhotosCount = 0;
    if (storagePaths.length > 0 && adminClient.storage?.from) {
      try {
        const { error: storageErr } = await adminClient.storage
          .from(LISTING_PHOTOS_BUCKET)
          .remove(storagePaths);
        if (!storageErr) {
          removedPhotosCount = storagePaths.length;
        }
      } catch {
        // Non-fatal: listing row is already deleted
      }
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: 'listing.delete',
        targetType: 'listing',
        targetId: listingId,
        details: {
          partName: listing.part_name || '',
          sellerId: listing.seller_id || null,
          removedPhotosCount
        }
      },
      { logger }
    );

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      deleted: true,
      listingId,
      removedPhotosCount
    });
  }));

  // ---------------------------------------------------------------------------
  // Rating Score & Review Moderation System
  // - Customer -> Seller: 1-5 star rating is AUTOMATIC (immediate score update),
  //   optional written review starts as `pending` until moderated by Super Admin.
  // - Seller -> Customer: 1-5 star rating ONLY (no written reviews allowed).
  // - Dual-layer persistence: uses `seller_ratings` / `buyer_ratings` tables
  //   when migration 012 is applied, and transparently falls back to durable
  //   structured records in `admin_audit_logs` if migration 012 is pending.
  // ---------------------------------------------------------------------------
  const RATING_FALLBACK_SELLER_TARGET = 'seller_rating_record';
  const RATING_FALLBACK_BUYER_TARGET = 'buyer_rating_record';

  function isMissingRatingsTableError(err) {
    if (!err) return false;
    const code = String(err.code || '');
    const msg = String(err.message || '').toLowerCase();
    return (
      code === '42P01' ||
      code === 'PGRST205' ||
      code === 'PGRST204' ||
      msg.includes('seller_ratings') ||
      msg.includes('buyer_ratings') ||
      msg.includes('schema cache') ||
      msg.includes('does not exist')
    );
  }

  function normalizeSellerRatingRecord(row = {}) {
    return {
      id: String(row.id || ''),
      orderId: String(row.order_id ?? row.orderId ?? ''),
      sellerId: String(row.seller_id ?? row.sellerId ?? ''),
      buyerId: String(row.buyer_id ?? row.buyerId ?? ''),
      buyerName: String(row.buyer_name ?? row.buyerName ?? 'مشتري موثق').trim() || 'مشتري موثق',
      sellerName: String(row.seller_name ?? row.sellerName ?? '').trim(),
      partName: String(row.part_name ?? row.partName ?? '').trim(),
      rating: Number(row.rating || 0),
      reviewText: String(row.review_text ?? row.reviewText ?? '').trim(),
      reviewStatus: String(row.review_status ?? row.reviewStatus ?? 'none').trim().toLowerCase(),
      moderatedBy: row.moderated_by ?? row.moderatedBy ?? null,
      moderatedAt: row.moderated_at ?? row.moderatedAt ?? null,
      moderationNote: String(row.moderation_note ?? row.moderationNote ?? '').trim(),
      createdAt: row.created_at ?? row.createdAt ?? null,
      updatedAt: row.updated_at ?? row.updatedAt ?? null
    };
  }

  function normalizeBuyerRatingRecord(row = {}) {
    return {
      id: String(row.id || ''),
      orderId: String(row.order_id ?? row.orderId ?? ''),
      buyerId: String(row.buyer_id ?? row.buyerId ?? ''),
      sellerId: String(row.seller_id ?? row.sellerId ?? ''),
      rating: Number(row.rating || 0),
      createdAt: row.created_at ?? row.createdAt ?? null
    };
  }

  async function authenticateMarketplaceUser(req, res) {
    res.set('Cache-Control', 'no-store');
    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    const token = authHeader.slice(7).trim();
    let claims;
    try {
      claims = await verifyIdToken(token, { env, signal: req.abortSignal });
    } catch (authErr) {
      if (req.timedOut || res.headersSent) return null;
      res.status(authErr?.status || 401).json({ error: authErr?.message || 'Invalid authentication token.' });
      return null;
    }
    if (req.timedOut || res.headersSent) return null;
    if (!claims?.uid || claims.isAnonymous || !ADMIN_UUID_REGEX.test(claims.uid)) {
      res.status(403).json({ error: 'Authenticated account is required.' });
      return null;
    }
    req.userId = claims.uid;
    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(503).json({ error: 'Server database client is not configured.' });
      return null;
    }
    return { claims, adminClient };
  }

  async function loadFallbackSellerRatings(adminClient) {
    const byId = new Map();
    const { data, error } = await adminClient
      .from('admin_audit_logs')
      .select('action, target_id, details, created_at')
      .eq('target_type', RATING_FALLBACK_SELLER_TARGET)
      .in('action', ['rating.seller_create', 'rating.seller_moderate'])
      .order('created_at', { ascending: true })
      .limit(5000);
    if (error || !Array.isArray(data)) return [];
    for (const entry of data) {
      const id = String(entry?.target_id || '').trim();
      const details = entry?.details && typeof entry.details === 'object' ? entry.details : null;
      if (!id || !details) continue;
      if (entry.action === 'rating.seller_create') {
        byId.set(id, normalizeSellerRatingRecord({ ...details, id, created_at: details.created_at || entry.created_at }));
      } else if (entry.action === 'rating.seller_moderate') {
        const prev = byId.get(id) || normalizeSellerRatingRecord({ ...details, id });
        byId.set(id, normalizeSellerRatingRecord({
          ...prev,
          reviewStatus: details.reviewStatus ?? details.review_status ?? prev.reviewStatus,
          moderatedBy: details.moderatedBy ?? details.moderated_by ?? prev.moderatedBy,
          moderatedAt: details.moderatedAt ?? details.moderated_at ?? entry.created_at,
          moderationNote: details.moderationNote ?? details.moderation_note ?? prev.moderationNote,
          updatedAt: details.updatedAt ?? details.updated_at ?? entry.created_at
        }));
      }
    }
    return Array.from(byId.values());
  }

  async function loadFallbackBuyerRatings(adminClient) {
    const byId = new Map();
    const { data, error } = await adminClient
      .from('admin_audit_logs')
      .select('action, target_id, details, created_at')
      .eq('target_type', RATING_FALLBACK_BUYER_TARGET)
      .eq('action', 'rating.buyer_create')
      .order('created_at', { ascending: true })
      .limit(5000);
    if (error || !Array.isArray(data)) return [];
    for (const entry of data) {
      const id = String(entry?.target_id || '').trim();
      const details = entry?.details && typeof entry.details === 'object' ? entry.details : null;
      if (!id || !details) continue;
      byId.set(id, normalizeBuyerRatingRecord({ ...details, id, created_at: details.created_at || entry.created_at }));
    }
    return Array.from(byId.values());
  }

  async function loadSellerRatings(adminClient, { sellerId, buyerId, orderId, ratingId } = {}) {
    let query = adminClient
      .from('seller_ratings')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(2000);
    if (sellerId) query = query.eq('seller_id', sellerId);
    if (buyerId) query = query.eq('buyer_id', buyerId);
    if (orderId) query = query.eq('order_id', orderId);
    if (ratingId) query = query.eq('id', ratingId);

    const { data, error } = await query;
    if (!error) {
      return { rows: (data || []).map(normalizeSellerRatingRecord), usedFallback: false };
    }
    if (!isMissingRatingsTableError(error)) {
      throw error;
    }
    let fallbackRows = await loadFallbackSellerRatings(adminClient);
    if (sellerId) fallbackRows = fallbackRows.filter(r => r.sellerId === sellerId);
    if (buyerId) fallbackRows = fallbackRows.filter(r => r.buyerId === buyerId);
    if (orderId) fallbackRows = fallbackRows.filter(r => r.orderId === orderId);
    if (ratingId) fallbackRows = fallbackRows.filter(r => r.id === ratingId);
    fallbackRows.sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
    return { rows: fallbackRows, usedFallback: true };
  }

  async function loadBuyerRatings(adminClient, { buyerId, sellerId, orderId } = {}) {
    let query = adminClient
      .from('buyer_ratings')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(2000);
    if (buyerId) query = query.eq('buyer_id', buyerId);
    if (sellerId) query = query.eq('seller_id', sellerId);
    if (orderId) query = query.eq('order_id', orderId);

    const { data, error } = await query;
    if (!error) {
      return { rows: (data || []).map(normalizeBuyerRatingRecord), usedFallback: false };
    }
    if (!isMissingRatingsTableError(error)) {
      throw error;
    }
    let fallbackRows = await loadFallbackBuyerRatings(adminClient);
    if (buyerId) fallbackRows = fallbackRows.filter(r => r.buyerId === buyerId);
    if (sellerId) fallbackRows = fallbackRows.filter(r => r.sellerId === sellerId);
    if (orderId) fallbackRows = fallbackRows.filter(r => r.orderId === orderId);
    fallbackRows.sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
    return { rows: fallbackRows, usedFallback: true };
  }

  async function insertSellerRatingRecord(adminClient, rowPayload, actorEmail = '') {
    const { data, error } = await adminClient
      .from('seller_ratings')
      .insert(rowPayload)
      .select('*')
      .single();

    if (!error && data) {
      return { record: normalizeSellerRatingRecord(data), duplicate: false, usedFallback: false };
    }
    if (error?.code === '23505') {
      return { record: null, duplicate: true, usedFallback: false };
    }
    if (!isMissingRatingsTableError(error)) {
      throw error;
    }

    const existingFallback = await loadFallbackSellerRatings(adminClient);
    if (existingFallback.some(item => item.orderId === rowPayload.order_id)) {
      return { record: null, duplicate: true, usedFallback: true };
    }

    const nowIso = new Date().toISOString();
    const recordId = crypto.randomUUID();
    const stored = {
      ...rowPayload,
      id: recordId,
      created_at: nowIso,
      updated_at: nowIso
    };
    const { error: fallbackInsertErr } = await adminClient
      .from('admin_audit_logs')
      .insert({
        admin_id: rowPayload.buyer_id,
        admin_email: actorEmail || 'buyer@system',
        action: 'rating.seller_create',
        target_type: RATING_FALLBACK_SELLER_TARGET,
        target_id: recordId,
        details: stored
      });
    if (fallbackInsertErr) {
      throw fallbackInsertErr;
    }
    return { record: normalizeSellerRatingRecord(stored), duplicate: false, usedFallback: true };
  }

  async function updateSellerRatingModerationRecord(adminClient, ratingId, patch, existingRecord, adminCtx) {
    const { data, error } = await adminClient
      .from('seller_ratings')
      .update({
        review_status: patch.reviewStatus,
        moderated_by: patch.moderatedBy,
        moderated_at: patch.moderatedAt,
        moderation_note: patch.moderationNote || null,
        updated_at: patch.updatedAt
      })
      .eq('id', ratingId)
      .select('*')
      .single();

    if (!error && data) {
      return { record: normalizeSellerRatingRecord(data), usedFallback: false };
    }
    if (!isMissingRatingsTableError(error)) {
      throw error;
    }

    const updated = {
      ...existingRecord,
      reviewStatus: patch.reviewStatus,
      moderatedBy: patch.moderatedBy,
      moderatedAt: patch.moderatedAt,
      moderationNote: patch.moderationNote || '',
      updatedAt: patch.updatedAt
    };
    const { error: fallbackErr } = await adminClient
      .from('admin_audit_logs')
      .insert({
        admin_id: adminCtx.claims.uid,
        admin_email: adminCtx.access.email || SUPER_ADMIN_EMAIL,
        action: 'rating.seller_moderate',
        target_type: RATING_FALLBACK_SELLER_TARGET,
        target_id: ratingId,
        details: updated
      });
    if (fallbackErr) {
      throw fallbackErr;
    }
    return { record: normalizeSellerRatingRecord(updated), usedFallback: true };
  }

  async function insertBuyerRatingRecord(adminClient, rowPayload, actorEmail = '') {
    const { data, error } = await adminClient
      .from('buyer_ratings')
      .insert(rowPayload)
      .select('*')
      .single();

    if (!error && data) {
      return { record: normalizeBuyerRatingRecord(data), duplicate: false, usedFallback: false };
    }
    if (error?.code === '23505') {
      return { record: null, duplicate: true, usedFallback: false };
    }
    if (!isMissingRatingsTableError(error)) {
      throw error;
    }

    const existingFallback = await loadFallbackBuyerRatings(adminClient);
    if (existingFallback.some(item => item.orderId === rowPayload.order_id)) {
      return { record: null, duplicate: true, usedFallback: true };
    }

    const nowIso = new Date().toISOString();
    const recordId = crypto.randomUUID();
    const stored = {
      ...rowPayload,
      id: recordId,
      created_at: nowIso
    };
    const { error: fallbackInsertErr } = await adminClient
      .from('admin_audit_logs')
      .insert({
        admin_id: rowPayload.seller_id,
        admin_email: actorEmail || 'seller@system',
        action: 'rating.buyer_create',
        target_type: RATING_FALLBACK_BUYER_TARGET,
        target_id: recordId,
        details: stored
      });
    if (fallbackInsertErr) {
      throw fallbackInsertErr;
    }
    return { record: normalizeBuyerRatingRecord(stored), duplicate: false, usedFallback: true };
  }

  // POST /api/ratings/seller — Customer rates seller (automatic score) + optional written review (Super Admin moderated)
  instance.post('/api/ratings/seller', asyncHandler(async (req, res) => {
    const ctx = await authenticateMarketplaceUser(req, res);
    if (!ctx) return;

    const orderId = String(req.body?.orderId || '').trim();
    if (!ADMIN_UUID_REGEX.test(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    const scoreCheck = validateRatingScore(req.body?.rating);
    if (!scoreCheck.valid) {
      res.status(400).json({ error: scoreCheck.error });
      return;
    }

    const reviewCheck = validateCustomerReviewText(req.body?.reviewText ?? req.body?.review_text);
    if (!reviewCheck.valid) {
      res.status(400).json({ error: reviewCheck.error });
      return;
    }

    const { data: order, error: orderErr } = await ctx.adminClient
      .from('orders')
      .select('id, seller_id, buyer_id, part_name, seller_name, buyer_name, status')
      .eq('id', orderId)
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (orderErr) {
      res.status(500).json({ error: 'تعذر التحقق من بيانات الطلب.' });
      return;
    }
    if (!order) {
      res.status(404).json({ error: 'الطلب غير موجود.' });
      return;
    }
    if (String(order.buyer_id || '') !== ctx.claims.uid) {
      res.status(403).json({ error: 'يمكن لصاحب الطلب فقط تقييم هذا التاجر.' });
      return;
    }
    let ratingEligible = isOrderEligibleForRating(order);
    if (!ratingEligible && demoCheckoutEnabled) {
      const manualMap = await loadManualCheckoutSummaries(ctx.adminClient, [order.id]);
      const manualSummary = manualMap.get(order.id) || null;
      if (manualSummary) {
        ratingEligible = isOrderEligibleForRating({ ...order, manualCheckout: manualSummary });
      }
    }
    if (!ratingEligible) {
      res.status(400).json({ error: 'لا يمكن تقييم التاجر إلا بعد الدفع أو اكتمال الطلب وتسليم القطعة.' });
      return;
    }
    if (!order.seller_id || !ADMIN_UUID_REGEX.test(String(order.seller_id))) {
      res.status(400).json({ error: 'بيانات التاجر المرتبطة بالطلب غير مكتملة.' });
      return;
    }

    let buyerDisplayName = String(order.buyer_name || '').trim();
    if (!buyerDisplayName) {
      try {
        const { data: buyerProfile } = await ctx.adminClient
          .from('buyer_profiles')
          .select('buyer_name')
          .eq('id', ctx.claims.uid)
          .maybeSingle();
        buyerDisplayName = String(buyerProfile?.buyer_name || '').trim();
      } catch {
        // Fallback name below
      }
    }

    const rowPayload = {
      order_id: order.id,
      seller_id: order.seller_id,
      buyer_id: ctx.claims.uid,
      buyer_name: buyerDisplayName || 'مشتري موثق',
      part_name: String(order.part_name || '').trim() || null,
      rating: scoreCheck.value,
      review_text: reviewCheck.hasReview ? reviewCheck.value : null,
      review_status: reviewCheck.hasReview ? 'pending' : 'none'
    };

    let insertResult;
    try {
      insertResult = await insertSellerRatingRecord(ctx.adminClient, rowPayload, ctx.claims.email || '');
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_rating_create_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        orderId,
        message: err?.message || 'Failed to save seller rating'
      }));
      res.status(500).json({ error: 'تعذر حفظ التقييم حالياً. يرجى المحاولة مرة أخرى.' });
      return;
    }

    if (req.timedOut || res.headersSent) return;
    if (insertResult.duplicate) {
      res.status(409).json({ error: 'لقد قمت بتقييم هذا الطلب مسبقاً.' });
      return;
    }

    let summary = computeRatingSummary([insertResult.record]);
    try {
      const { rows: sellerRatings } = await loadSellerRatings(ctx.adminClient, { sellerId: order.seller_id });
      summary = computeRatingSummary(sellerRatings);
    } catch {
      // Keep single-record summary fallback
    }

    if (req.timedOut || res.headersSent) return;
    res.status(201).json({
      rating: insertResult.record,
      summary,
      message: reviewCheck.hasReview
        ? 'تم احتساب تقييمك للتاجر فوراً، ومراجعتك المكتوبة قيد مراجعة الإدارة قبل النشر.'
        : 'تم احتساب تقييمك للتاجر بنجاح.'
    });
  }));

  // POST /api/ratings/buyer — Seller rates customer (1-5 stars ONLY, no written review allowed)
  instance.post('/api/ratings/buyer', asyncHandler(async (req, res) => {
    const ctx = await authenticateMarketplaceUser(req, res);
    if (!ctx) return;

    const orderId = String(req.body?.orderId || '').trim();
    if (!ADMIN_UUID_REGEX.test(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    const validation = validateSellerToBuyerRatingPayload(req.body || {});
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const { data: order, error: orderErr } = await ctx.adminClient
      .from('orders')
      .select('id, seller_id, buyer_id, status')
      .eq('id', orderId)
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (orderErr) {
      res.status(500).json({ error: 'تعذر التحقق من بيانات الطلب.' });
      return;
    }
    if (!order) {
      res.status(404).json({ error: 'الطلب غير موجود.' });
      return;
    }
    if (String(order.seller_id || '') !== ctx.claims.uid) {
      res.status(403).json({ error: 'يمكن للتاجر صاحب الطلب فقط تقييم هذا المشتري.' });
      return;
    }
    if (!isOrderEligibleForRating(order)) {
      res.status(400).json({ error: 'لا يمكن تقييم المشتري إلا بعد اكتمال الطلب وتسليم القطعة.' });
      return;
    }
    if (!order.buyer_id || !ADMIN_UUID_REGEX.test(String(order.buyer_id))) {
      res.status(400).json({ error: 'لا يوجد حساب مشتري مسجل مرتبط بهذا الطلب لتقييمه.' });
      return;
    }

    const rowPayload = {
      order_id: order.id,
      buyer_id: order.buyer_id,
      seller_id: ctx.claims.uid,
      rating: validation.rating
    };

    let insertResult;
    try {
      insertResult = await insertBuyerRatingRecord(ctx.adminClient, rowPayload, ctx.claims.email || '');
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'buyer_rating_create_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        orderId,
        message: err?.message || 'Failed to save buyer rating'
      }));
      res.status(500).json({ error: 'تعذر حفظ تقييم المشتري حالياً.' });
      return;
    }

    if (req.timedOut || res.headersSent) return;
    if (insertResult.duplicate) {
      res.status(409).json({ error: 'لقد قمت بتقييم المشتري لهذا الطلب مسبقاً.' });
      return;
    }

    let summary = computeRatingSummary([insertResult.record]);
    try {
      const { rows: buyerRatings } = await loadBuyerRatings(ctx.adminClient, { buyerId: order.buyer_id });
      summary = computeRatingSummary(buyerRatings);
    } catch {
      // Keep single-record summary fallback
    }

    if (req.timedOut || res.headersSent) return;
    res.status(201).json({
      rating: insertResult.record,
      summary,
      message: 'تم تسجيل تقييم المشتري بنجاح.'
    });
  }));

  // GET /api/ratings/my-orders — Authenticated buyer or seller fetches their order rating states and summaries
  instance.get('/api/ratings/my-orders', asyncHandler(async (req, res) => {
    const ctx = await authenticateMarketplaceUser(req, res);
    if (!ctx) return;

    const uid = ctx.claims.uid;
    try {
      const [
        asBuyerSellerRatings,
        asSellerSellerRatings,
        asBuyerBuyerRatings,
        asSellerBuyerRatings
      ] = await Promise.all([
        loadSellerRatings(ctx.adminClient, { buyerId: uid }),
        loadSellerRatings(ctx.adminClient, { sellerId: uid }),
        loadBuyerRatings(ctx.adminClient, { buyerId: uid }),
        loadBuyerRatings(ctx.adminClient, { sellerId: uid })
      ]);

      const sellerRatingsByOrderId = {};
      for (const row of asBuyerSellerRatings.rows) {
        sellerRatingsByOrderId[row.orderId] = row;
      }
      for (const row of asSellerSellerRatings.rows) {
        if (!sellerRatingsByOrderId[row.orderId]) {
          // For sellers viewing their received ratings, never expose unmoderated/rejected review text
          sellerRatingsByOrderId[row.orderId] = {
            ...row,
            reviewText: row.reviewStatus === 'approved' ? row.reviewText : ''
          };
        }
      }

      const buyerRatingsByOrderId = {};
      for (const row of [...asBuyerBuyerRatings.rows, ...asSellerBuyerRatings.rows]) {
        buyerRatingsByOrderId[row.orderId] = row;
      }

      // If caller has orders as a seller, include aggregate buyer scores for their customers
      const buyerSummariesById = {};
      try {
        const { data: sellerOrders } = await ctx.adminClient
          .from('orders')
          .select('buyer_id')
          .eq('seller_id', uid)
          .not('buyer_id', 'is', null)
          .limit(500);
        const uniqueBuyerIds = Array.from(new Set(
          (sellerOrders || []).map(o => String(o?.buyer_id || '').trim()).filter(id => ADMIN_UUID_REGEX.test(id))
        ));
        if (uniqueBuyerIds.length > 0) {
          const { rows: allBuyerRatings } = await loadBuyerRatings(ctx.adminClient, {});
          const grouped = new Map();
          for (const br of allBuyerRatings) {
            if (!uniqueBuyerIds.includes(br.buyerId)) continue;
            if (!grouped.has(br.buyerId)) grouped.set(br.buyerId, []);
            grouped.get(br.buyerId).push(br);
          }
          for (const bId of uniqueBuyerIds) {
            const list = grouped.get(bId) || [];
            if (list.length > 0) {
              buyerSummariesById[bId] = computeRatingSummary(list);
            }
          }
        }
      } catch {
        // Non-fatal: buyer summaries are optional enrichment
      }

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        sellerRatingsByOrderId,
        buyerRatingsByOrderId,
        mySellerRatingSummary: computeRatingSummary(asSellerSellerRatings.rows),
        myBuyerRatingSummary: computeRatingSummary(asBuyerBuyerRatings.rows),
        buyerSummariesById
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'ratings_my_orders_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: uid,
        message: err?.message || 'Failed to load order ratings'
      }));
      res.status(500).json({ error: 'تعذر تحميل التقييمات.' });
    }
  }));

  // GET /api/sellers/:sellerId/reviews — Public automatic star score + Super-Admin-approved written reviews
  instance.get('/api/sellers/:sellerId/reviews', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const sellerId = String(req.params.sellerId || '').trim();
    if (!ADMIN_UUID_REGEX.test(sellerId)) {
      res.status(200).json({
        sellerId,
        summary: computeRatingSummary([]),
        reviews: []
      });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(200).json({
        sellerId,
        summary: computeRatingSummary([]),
        reviews: []
      });
      return;
    }

    try {
      const [{ rows }, profiles] = await Promise.all([
        loadSellerRatings(adminClient, { sellerId }),
        loadActiveSellerProfiles(adminClient, { sellerId })
      ]);
      const photoResponseMinutes = profiles.length ? await loadPhotoResponseMinutes(adminClient, sellerId) : null;
      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        sellerId,
        summary: computeRatingSummary(rows),
        reviews: filterPublicSellerReviews(rows),
        photoResponseMinutes
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_public_reviews_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        sellerId,
        message: err?.message || 'Failed to load seller reviews'
      }));
      res.status(500).json({ error: 'تعذر تحميل تقييمات التاجر.' });
    }
  }));

  // ---------------------------------------------------------------------------
  // Public Seller Directory & Seller Profile Helpers + Endpoints
  // ---------------------------------------------------------------------------

  const PUBLIC_SELLER_SELECT_TIERS = [
    'id, store_name, seller_name, phone, address, governorate, area, avatar_url, is_verified, is_suspended, stocked_makes, stocked_models, created_at',
    'id, store_name, seller_name, phone, address, governorate, area, is_verified, is_suspended, stocked_makes, stocked_models, created_at',
    'id, store_name, seller_name, phone, address, governorate, area, is_verified, is_suspended, created_at',
    'id, store_name, seller_name, phone, address, governorate, area, created_at'
  ];

  async function loadPhotoResponseMinutes(adminClient, sellerId) {
    try {
      const { data, error } = await adminClient.rpc('seller_photo_response_minutes', { p_seller_id: sellerId });
      if (error) throw error;
      return normalizePhotoResponseMinutes(data);
    } catch (err) {
      logger?.warn?.(`Photo response metric unavailable: ${err?.message || err}`);
      return null;
    }
  }

  async function loadDirectoryPhotoResponseMinutes(adminClient, profiles) {
    if (!profiles.length) return new Map();
    try {
      const { data, error } = await adminClient.rpc('seller_photo_response_minutes_batch', {
        p_seller_ids: profiles.map(profile => profile.id)
      });
      if (error) throw error;
      return new Map((data || []).map(row => [row.seller_id, normalizePhotoResponseMinutes(row.minutes)]));
    } catch (err) {
      logger?.warn?.(`Directory photo response metrics unavailable: ${err?.message || err}`);
      return new Map();
    }
  }

  async function loadActiveSellerProfiles(adminClient, { sellerId = '' } = {}) {
    let lastError = null;
    for (const selectColumns of PUBLIC_SELLER_SELECT_TIERS) {
      let query = adminClient.from('seller_profiles').select(selectColumns);
      if (sellerId) {
        query = query.eq('id', sellerId).limit(1);
      } else {
        query = query.limit(500);
      }
      const { data, error } = await query;
      if (!error) {
        const rows = Array.isArray(data) ? data : [];
        return rows.filter(row => row && row.is_verified === true && row.is_suspended !== true);
      }
      lastError = error;
      const code = String(error.code || '');
      const msg = String(error.message || '').toLowerCase();
      const missingOptionalCol = (code === '42703' || code === 'PGRST204') && (
        msg.includes('avatar_url') ||
        msg.includes('stocked_makes') ||
        msg.includes('stocked_models') ||
        msg.includes('is_verified') ||
        msg.includes('is_suspended')
      );
      if (!missingOptionalCol) {
        throw error;
      }
    }
    if (lastError) throw lastError;
    return [];
  }

  function formatPublicSellerLocation(profile = {}) {
    const gov = String(profile.governorate || '').trim();
    const area = String(profile.area || '').trim();
    const addr = String(profile.address || '').trim();
    const region = [gov, area].filter(Boolean).join('، ');
    if (region && addr) {
      const normAddr = addr.replace(/\s+/g, ' ');
      const normRegion = region.replace(/\s+/g, ' ');
      if (normAddr.startsWith(normRegion) || (gov && area && normAddr.includes(gov) && normAddr.includes(area))) {
        return addr;
      }
      if (gov && !area && normAddr.startsWith(gov)) {
        return addr;
      }
      return `${region} - ${addr}`;
    }
    return region || addr || 'مصر';
  }

  function mapPublicSellerProfile(profile, { sellerListings = [], sellerRatings = [], completedOrdersCount = 0 } = {}) {
    const derivedVehicles = deriveSellerVehiclesFromListings(sellerListings);
    const ratingSummary = computeRatingSummary(sellerRatings);
    const publicReviews = filterPublicSellerReviews(sellerRatings);
    const categories = Array.from(new Set(
      (sellerListings || [])
        .map(item => String(item?.category || '').trim())
        .filter(Boolean)
    )).slice(0, 12);

    const storeName = String(profile.store_name || profile.seller_name || 'تاجر معتمد').trim();
    const sellerName = String(profile.seller_name || '').trim();

    const rawAvatar = sanitizeImageUrl(profile.avatar_url || '', '');
    const avatarUrl = rawAvatar && (!rawAvatar.startsWith('data:') || rawAvatar.length <= MAX_IMAGE_DATA_URL_LENGTH)
      ? rawAvatar
      : '';

    return {
      id: String(profile.id || ''),
      storeName,
      sellerName: sellerName && sellerName !== storeName ? sellerName : '',
      phone: String(profile.phone || '').trim(),
      governorate: String(profile.governorate || '').trim(),
      area: String(profile.area || '').trim(),
      address: String(profile.address || '').trim(),
      location: formatPublicSellerLocation(profile),
      avatarUrl,
      isVerified: Boolean(profile.is_verified),
      stockedMakes: derivedVehicles.stockedMakes,
      stockedModels: derivedVehicles.stockedModels,
      stockedVehicles: derivedVehicles.stockedVehicles,
      vehiclesSyncedAutomatically: true,
      activeListingsCount: sellerListings.length,
      completedOrdersCount: Math.max(0, Number(completedOrdersCount) || 0),
      ratingSummary,
      publishedReviewsCount: publicReviews.length,
      categories,
      createdAt: profile.created_at || null
    };
  }

  function mapPublicSellerListing(row = {}) {
    const photoUrls = Array.isArray(row.photo_urls)
      ? row.photo_urls.filter(u => typeof u === 'string' && u.trim()).slice(0, 8)
      : [];
    const warrantyDays = normalizeWarrantyDays(row.warranty_days, DEFAULT_WARRANTY_DAYS);
    const parsedCondition = parsePartCondition(row);
    return {
      id: String(row.id || ''),
      sellerId: String(row.seller_id || ''),
      partName: String(row.part_name || '').trim(),
      make: String(row.make || '').trim(),
      model: String(row.model || '').trim(),
      year: String(row.year || '').trim(),
      category: String(row.category || '').trim(),
      subcategory: String(row.subcategory || '').trim(),
      condition: String(row.condition || 'استيراد').trim(),
      partType: parsedCondition.partType,
      conditionGrade: parsedCondition.conditionGrade,
      manufacturerCountry: parsedCondition.manufacturerCountry,
      price: Number(row.price) || 0,
      quantity: row.quantity != null ? Number(row.quantity) : 1,
      reservedQuantity: Number(row.reserved_quantity) || 0,
      trackInventory: Boolean(row.track_inventory),
      warrantyDays,
      returnTerms: formatWarrantyLabel(warrantyDays, 'ar'),
      deliveryTerms: String(row.delivery_terms || '').trim(),
      fitmentEvidence: String(row.fitment_evidence || '').trim(),
      photoUrls,
      createdAt: row.created_at || null
    };
  }

  // GET /api/sellers — Public directory of active sellers with merged cars/models, ratings, and inventory counts
  instance.get('/api/sellers', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(200).json({ sellers: [], total: 0 });
      return;
    }

    try {
      const [profiles, listingsRes, ratingsRes, ordersRes] = await Promise.all([
        loadActiveSellerProfiles(adminClient),
        adminClient
          .from('listings')
          .select('id, seller_id, make, model, year, category, price, status, is_available, track_inventory, quantity, reserved_quantity')
          .eq('status', 'approved')
          .eq('is_available', true)
          .limit(3000),
        loadSellerRatings(adminClient, {}).catch(() => ({ rows: [] })),
        Promise.resolve(
          adminClient
            .from('orders')
            .select('id, seller_id, status')
            .in('status', ['delivered', 'completed'])
            .limit(3000)
        ).catch(() => ({ data: [] }))
      ]);

      const listingsBySeller = new Map();
      for (const row of listingsRes?.data || []) {
        const sId = String(row?.seller_id || '').trim();
        if (!sId) continue;
        if (!listingsBySeller.has(sId)) listingsBySeller.set(sId, []);
        listingsBySeller.get(sId).push(row);
      }

      const ratingsBySeller = new Map();
      for (const row of ratingsRes?.rows || []) {
        const sId = String(row?.sellerId || '').trim();
        if (!sId) continue;
        if (!ratingsBySeller.has(sId)) ratingsBySeller.set(sId, []);
        ratingsBySeller.get(sId).push(row);
      }

      const completedOrdersBySeller = new Map();
      for (const row of ordersRes?.data || []) {
        const sId = String(row?.seller_id || '').trim();
        if (!sId) continue;
        completedOrdersBySeller.set(sId, (completedOrdersBySeller.get(sId) || 0) + 1);
      }

      const photoResponses = await loadDirectoryPhotoResponseMinutes(adminClient, profiles);
      const sellers = profiles
        .map(profile => {
          const sId = String(profile.id || '');
          const seller = mapPublicSellerProfile(profile, {
            sellerListings: listingsBySeller.get(sId) || [],
            sellerRatings: ratingsBySeller.get(sId) || [],
            completedOrdersCount: completedOrdersBySeller.get(sId) || 0
          });
          seller.photoResponseMinutes = photoResponses.get(sId) ?? null;
          return seller;
        })
        .sort((a, b) => {
          if (Number(b.isVerified) !== Number(a.isVerified)) {
            return Number(b.isVerified) - Number(a.isVerified);
          }
          if (b.ratingSummary.average !== a.ratingSummary.average) {
            return b.ratingSummary.average - a.ratingSummary.average;
          }
          if (b.ratingSummary.count !== a.ratingSummary.count) {
            return b.ratingSummary.count - a.ratingSummary.count;
          }
          if (b.activeListingsCount !== a.activeListingsCount) {
            return b.activeListingsCount - a.activeListingsCount;
          }
          return a.storeName.localeCompare(b.storeName, 'ar');
        });

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({ sellers, total: sellers.length });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'public_sellers_list_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        message: err?.message || 'Failed to load public sellers directory'
      }));
      res.status(500).json({ error: 'تعذر تحميل قائمة التجار حالياً.' });
    }
  }));

  // Bounded in-memory Geocoding cache (24h TTL <= 30-day Google Maps Platform ToS ceiling)
  const sellerGeocodeCache = new Map();
  const sellerGeocodeInFlight = new Map();
  const NEGATIVE_GEOCODE_TTL_MS = 60 * 60 * 1000;

  function readGeocodeCache(cacheKey) {
    const entry = sellerGeocodeCache.get(cacheKey);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      sellerGeocodeCache.delete(cacheKey);
      return undefined;
    }
    // Refresh LRU order
    sellerGeocodeCache.delete(cacheKey);
    sellerGeocodeCache.set(cacheKey, entry);
    return entry.value;
  }

  function writeGeocodeCache(cacheKey, value, ttlMs = GMP_GEOCODE_CACHE_TTL_MS) {
    if (sellerGeocodeCache.size >= GMP_GEOCODE_CACHE_MAX_ENTRIES) {
      const oldestKey = sellerGeocodeCache.keys().next().value;
      if (oldestKey !== undefined) sellerGeocodeCache.delete(oldestKey);
    }
    sellerGeocodeCache.set(cacheKey, {
      value,
      expiresAt: Date.now() + Math.min(ttlMs, GMP_GEOCODE_CACHE_TTL_MS)
    });
  }

  async function geocodeSingleEgyptAddress(queryText, { apiKey, lang = 'ar', signal } = {}) {
    const normalizedKey = `${lang}:${String(queryText || '').trim().toLowerCase()}`;
    const cached = readGeocodeCache(normalizedKey);
    if (cached !== undefined) {
      return { ok: true, quotaExceeded: false, result: cached, fromCache: true };
    }
    if (sellerGeocodeInFlight.has(normalizedKey)) {
      return sellerGeocodeInFlight.get(normalizedKey);
    }

    const work = (async () => {
      // Primary: Google Maps Geocoding API v4 with FieldMask & Solution Attribution ID
      const v4Url = `https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(queryText)}?regionCode=EG&languageCode=${encodeURIComponent(lang)}`;
      let v4Response = null;
      let v4Payload = null;
      try {
        v4Response = await geocodeFetcher(v4Url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': 'results.placeId,results.location,results.formattedAddress',
            'X-Goog-Maps-Solution-ID': GMP_ATTRIBUTION_ID
          },
          signal
        });
        v4Payload = await v4Response.json().catch(() => null);
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        v4Response = null;
      }

      if (v4Response) {
        const parsedV4 = parseGoogleGeocodeResponse(v4Payload, v4Response.status);
        if (parsedV4.quotaExceeded) {
          return { ok: false, quotaExceeded: true, result: null, fromCache: false };
        }
        if (parsedV4.ok) {
          writeGeocodeCache(
            normalizedKey,
            parsedV4.result,
            parsedV4.result ? GMP_GEOCODE_CACHE_TTL_MS : NEGATIVE_GEOCODE_TTL_MS
          );
          return { ok: true, quotaExceeded: false, result: parsedV4.result, fromCache: false };
        }
        // Only fall back to Geocoding JSON REST endpoint if v4 endpoint is not enabled on the project (403/404)
        if (v4Response.status !== 403 && v4Response.status !== 404) {
          return { ok: false, quotaExceeded: false, result: null, fromCache: false };
        }
      }

      // Fallback: Google Maps Geocoding REST API (JSON)
      const v3Url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(queryText)}&region=eg&language=${encodeURIComponent(lang)}&key=${encodeURIComponent(apiKey)}`;
      const v3Response = await geocodeFetcher(v3Url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal
      });
      const v3Payload = await v3Response.json().catch(() => null);
      const parsedV3 = parseGoogleGeocodeResponse(v3Payload, v3Response.status);
      if (parsedV3.quotaExceeded) {
        return { ok: false, quotaExceeded: true, result: null, fromCache: false };
      }
      if (parsedV3.ok) {
        writeGeocodeCache(
          normalizedKey,
          parsedV3.result,
          parsedV3.result ? GMP_GEOCODE_CACHE_TTL_MS : NEGATIVE_GEOCODE_TTL_MS
        );
        return { ok: true, quotaExceeded: false, result: parsedV3.result, fromCache: false };
      }
      return { ok: false, quotaExceeded: false, result: null, fromCache: false };
    })();

    sellerGeocodeInFlight.set(normalizedKey, work);
    try {
      return await work;
    } finally {
      sellerGeocodeInFlight.delete(normalizedKey);
    }
  }

  // GET /api/sellers/count — Lightweight public count of verified, active sellers
  instance.get('/api/sellers/count', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(200).json({ count: 0 });
      return;
    }
    try {
      let { count, error } = await adminClient
        .from('seller_profiles')
        .select('id', { count: 'exact', head: true })
        .eq('is_verified', true)
        .eq('is_suspended', false);
      if (error && (error.code === '42703' || error.code === 'PGRST204')) {
        ({ count, error } = await adminClient
          .from('seller_profiles')
          .select('id', { count: 'exact', head: true })
          .eq('is_verified', true));
      }
      if (error) throw error;
      res.status(200).json({ count: Number.isFinite(count) ? count : 0 });
    } catch (err) {
      logger?.warn?.(`Public seller count unavailable: ${err?.message || err}`);
      res.status(200).json({ count: 0 });
    }
  }));

  // GET /api/sellers/map-locations — Server-side Google Maps Geocoding proxy for active verified sellers only
  instance.get('/api/sellers/map-locations', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const mapsApiKey = String(env.VITE_GOOGLE_MAPS_API_KEY || env.GOOGLE_MAPS_API_KEY || '').trim();
    if (!mapsApiKey) {
      res.status(200).json({ locations: {}, configured: false, quotaExceeded: false });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(200).json({ locations: {}, configured: true, quotaExceeded: false });
      return;
    }

    const lang = String(req.query?.lang || '').toLowerCase().startsWith('en') ? 'en' : 'ar';

    try {
      const profiles = await loadActiveSellerProfiles(adminClient);
      const locations = {};
      let quotaExceeded = false;
      let outboundCount = 0;
      const MAX_UNCACHED_LOOKUPS_PER_REQUEST = 25;

      for (const profile of profiles) {
        if (req.timedOut || res.headersSent) return;
        const sellerId = String(profile?.id || '').trim();
        if (!sellerId) continue;
        const queries = buildSellerGeocodeQueries(profile);
        if (!queries.length) continue;

        for (const queryText of queries) {
          const normalizedKey = `${lang}:${queryText.toLowerCase()}`;
          const isAlreadyCached = readGeocodeCache(normalizedKey) !== undefined;
          if (!isAlreadyCached && outboundCount >= MAX_UNCACHED_LOOKUPS_PER_REQUEST) {
            break;
          }
          const outcome = await geocodeSingleEgyptAddress(queryText, {
            apiKey: mapsApiKey,
            lang,
            signal: req.abortSignal
          });
          if (!outcome.fromCache) {
            outboundCount += 1;
          }
          if (outcome.quotaExceeded) {
            quotaExceeded = true;
            break;
          }
          if (outcome.result) {
            locations[sellerId] = outcome.result;
            break;
          }
        }
        if (quotaExceeded) break;
      }

      if (req.timedOut || res.headersSent) return;
      if (quotaExceeded) {
        res.status(429).json({
          error: 'Google Maps Platform quota reached.',
          code: 'GMP_QUOTA_EXCEEDED',
          quotaExceeded: true,
          configured: true,
          locations
        });
        return;
      }
      res.status(200).json({
        locations,
        configured: true,
        quotaExceeded: false
      });
    } catch (err) {
      if (req.timedOut || res.headersSent) return;
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_map_locations_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        message: err?.message || 'Failed to resolve seller map coordinates'
      }));
      res.status(500).json({ error: 'تعذر تحديد مواقع التجار على الخريطة حالياً.' });
    }
  }));

  // GET /api/sellers/:sellerId — Public seller profile with full public details, cars/models, ratings, approved reviews, and active parts
  instance.get('/api/sellers/:sellerId', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const sellerId = String(req.params.sellerId || '').trim();
    if (!ADMIN_UUID_REGEX.test(sellerId)) {
      res.status(400).json({ error: 'معرّف التاجر غير صالح.' });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(404).json({ error: 'تعذر العثور على ملف التاجر.' });
      return;
    }

    try {
      const profiles = await loadActiveSellerProfiles(adminClient, { sellerId });
      const profile = profiles[0] || null;
      if (!profile) {
        res.status(404).json({ error: 'ملف التاجر غير موجود أو غير متاح حالياً.' });
        return;
      }

      const [listingsRes, ratingsRes, ordersRes, photoResponseRes] = await Promise.all([
        adminClient
          .from('listings')
          .select('id, seller_id, part_name, part_number, make, model, year, category, subcategory, condition, price, quantity, reserved_quantity, track_inventory, warranty_days, return_terms, delivery_terms, fitment_evidence, photo_urls, status, is_available, created_at')
          .eq('seller_id', sellerId)
          .eq('status', 'approved')
          .eq('is_available', true)
          .order('created_at', { ascending: false })
          .limit(200),
        loadSellerRatings(adminClient, { sellerId }).catch(() => ({ rows: [] })),
        Promise.resolve(
          adminClient
            .from('orders')
            .select('id', { count: 'exact', head: true })
            .eq('seller_id', sellerId)
            .in('status', ['delivered', 'completed'])
        ).catch(() => ({ count: 0 })),
        loadPhotoResponseMinutes(adminClient, sellerId)
      ]);

      const rawListings = Array.isArray(listingsRes?.data) ? listingsRes.data : [];
      const sellerRatings = Array.isArray(ratingsRes?.rows) ? ratingsRes.rows : [];
      const completedOrdersCount = Number(ordersRes?.count) || 0;

      const seller = mapPublicSellerProfile(profile, {
        sellerListings: rawListings,
        sellerRatings,
        completedOrdersCount
      });
      seller.photoResponseMinutes = photoResponseRes;
      const reviews = filterPublicSellerReviews(sellerRatings);
      const listings = rawListings.map(mapPublicSellerListing);

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        seller,
        ratingSummary: seller.ratingSummary,
        reviews,
        listings
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'public_seller_profile_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        sellerId,
        message: err?.message || 'Failed to load seller profile'
      }));
      res.status(500).json({ error: 'تعذر تحميل ملف التاجر حالياً.' });
    }
  }));

  // GET /api/admin/reviews — Super Admin ONLY: list written customer reviews for moderation
  instance.get('/api/admin/reviews', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true, requireSuperAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    try {
      const { rows: allRatings } = await loadSellerRatings(adminClient, {});
      const sellerIds = Array.from(new Set(allRatings.map(r => r.sellerId).filter(id => ADMIN_UUID_REGEX.test(id))));
      const sellerNameMap = new Map();
      if (sellerIds.length > 0) {
        const { data: sellers } = await adminClient
          .from('seller_profiles')
          .select('id, store_name, seller_name')
          .in('id', sellerIds);
        for (const s of sellers || []) {
          sellerNameMap.set(String(s.id), String(s.store_name || s.seller_name || '').trim());
        }
      }

      const writtenReviews = allRatings
        .filter(r => r.reviewText.length > 0 && r.reviewStatus !== 'none')
        .map(r => ({
          ...r,
          sellerName: sellerNameMap.get(r.sellerId) || r.sellerName || 'تاجر معتمد'
        }));

      const statusPriority = { pending: 0, approved: 1, rejected: 2 };
      writtenReviews.sort((a, b) => {
        const pa = statusPriority[a.reviewStatus] ?? 3;
        const pb = statusPriority[b.reviewStatus] ?? 3;
        if (pa !== pb) return pa - pb;
        return Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '');
      });

      const pendingCount = writtenReviews.filter(r => r.reviewStatus === 'pending').length;
      const approvedCount = writtenReviews.filter(r => r.reviewStatus === 'approved').length;
      const rejectedCount = writtenReviews.filter(r => r.reviewStatus === 'rejected').length;
      const overallSummary = computeRatingSummary(allRatings);

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        reviews: writtenReviews,
        counts: {
          all: writtenReviews.length,
          pending: pendingCount,
          approved: approvedCount,
          rejected: rejectedCount
        },
        ratingStats: {
          totalSellerRatings: overallSummary.count,
          averageSellerRating: overallSummary.average,
          totalWrittenReviews: writtenReviews.length,
          pendingReviews: pendingCount,
          approvedReviews: approvedCount,
          rejectedReviews: rejectedCount
        }
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_reviews_list_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        message: err?.message || 'Failed to load admin reviews'
      }));
      res.status(500).json({ error: 'Failed to load reviews for moderation.' });
    }
  }));

  // POST /api/admin/reviews/:ratingId/moderate — Super Admin ONLY: approve or reject written review (star rating stays automatic)
  instance.post('/api/admin/reviews/:ratingId/moderate', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true, requireSuperAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const ratingId = String(req.params.ratingId || '').trim();
    if (!ADMIN_UUID_REGEX.test(ratingId)) {
      res.status(400).json({ error: 'Invalid review ID format.' });
      return;
    }

    const decision = String(req.body?.decision || '').trim().toLowerCase();
    if (decision !== 'approved' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be "approved" or "rejected".' });
      return;
    }

    const moderationNote = String(req.body?.moderationNote ?? req.body?.moderation_note ?? '')
      .replace(/\r\n/g, '\n')
      .trim()
      .slice(0, MAX_MODERATION_NOTE_LENGTH);

    try {
      const { rows } = await loadSellerRatings(adminClient, { ratingId });
      const existing = rows[0] || null;
      if (!existing) {
        res.status(404).json({ error: 'Review record not found.' });
        return;
      }
      if (!existing.reviewText) {
        res.status(400).json({ error: 'This rating has no written review text to moderate.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const { record: updated } = await updateSellerRatingModerationRecord(
        adminClient,
        ratingId,
        {
          reviewStatus: decision,
          moderatedBy: ctx.claims.uid,
          moderatedAt: nowIso,
          moderationNote,
          updatedAt: nowIso
        },
        existing,
        ctx
      );

      await writeAdminAuditLog(
        adminClient,
        {
          adminId: ctx.claims.uid,
          adminEmail: ctx.access.email,
          action: decision === 'approved' ? 'review.approve' : 'review.reject',
          targetType: 'seller_review',
          targetId: ratingId,
          details: {
            orderId: existing.orderId,
            sellerId: existing.sellerId,
            rating: existing.rating,
            decision,
            moderationNote: moderationNote || null
          }
        },
        { logger }
      );

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        review: updated,
        message: decision === 'approved'
          ? 'Review approved and published to the seller profile.'
          : 'Review rejected and hidden from public view. Star rating remains counted.'
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_review_moderate_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        ratingId,
        message: err?.message || 'Moderation failed'
      }));
      res.status(500).json({ error: 'Failed to update review moderation status.' });
    }
  }));

  // ---------------------------------------------------------------------------
  // Zero-Login Guest Orders, Silent Lead Tracking, Buyer Claiming, Seller ROI,
  // and Admin Nationwide Shipping Monitor APIs
  // ---------------------------------------------------------------------------

  const FALLBACK_GUEST_ORDER_TARGET = 'guest_order_record';
  const FALLBACK_ORDER_SHIPPING_TARGET = 'order_shipping_monitor';
  const FALLBACK_ORDER_VISUAL_TARGET = 'order_visual_proof';
  const FALLBACK_ORDER_CLAIM_TARGET = 'guest_order_claim';
  const FALLBACK_SELLER_LEAD_TARGET = 'seller_lead_record';

  const fallbackGuestOrdersMemory = new Map();
  const fallbackShippingOverridesMemory = new Map();
  const fallbackVisualOverridesMemory = new Map();
  const fallbackOrderClaimsMemory = new Map();
  const fallbackSellerLeadsMemory = [];

  const ORDER_IDEMPOTENCY_TTL_MS = 5 * 60 * 1000;
  const orderIdempotencyCache = new Map();

  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of orderIdempotencyCache.entries()) {
      if (entry.expiresAt <= now) orderIdempotencyCache.delete(key);
    }
  }, 60 * 1000).unref();

  function isMissingOrderShippingSchemaError(err) {
    if (!err) return false;
    const code = String(err.code || '');
    const msg = String(err.message || '').toLowerCase();
    return (
      code === '42P01' ||
      code === 'PGRST205' ||
      code === 'PGRST204' ||
      code === '42703' ||
      code === '23502' ||
      msg.includes('seller_leads') ||
      msg.includes('shipping_status') ||
      msg.includes('governorate') ||
      msg.includes('address_notes') ||
      msg.includes('buyer_phone_normalized') ||
      msg.includes('tracking_code') ||
      msg.includes('monitoring_notes') ||
      msg.includes('visual_status') ||
      msg.includes('inspection_photos') ||
      msg.includes('inspection_video_url') ||
      msg.includes('worker_name') ||
      msg.includes('visual_updated_at') ||
      msg.includes('buyer_decision_at') ||
      msg.includes('buyer_id') ||
      msg.includes('schema cache') ||
      msg.includes('does not exist')
    );
  }

  function isMissingVisualProofColumnsError(err) {
    if (!err) return false;
    const code = String(err.code || '');
    const msg = String(err.message || '').toLowerCase();
    return (
      (code === '42703' || code === 'PGRST204' || msg.includes('schema cache') || msg.includes('does not exist')) &&
      (
        msg.includes('visual_status') ||
        msg.includes('inspection_photos') ||
        msg.includes('inspection_video_url') ||
        msg.includes('worker_name') ||
        msg.includes('visual_updated_at') ||
        msg.includes('buyer_decision_at')
      )
    );
  }

  async function tryAuthenticateOptionalUser(req) {
    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) {
      return null;
    }
    const token = authHeader.slice(7).trim();
    if (!token) return null;
    try {
      const claims = await verifyIdToken(token, { env, signal: req.abortSignal });
      if (!claims?.uid || claims.isAnonymous) return null;
      return claims;
    } catch {
      return null;
    }
  }

  async function hydrateFallbackOrderStore(adminClient) {
    const guestOrders = new Map(fallbackGuestOrdersMemory);
    const shippingOverrides = new Map(fallbackShippingOverridesMemory);
    const visualOverrides = new Map(fallbackVisualOverridesMemory);
    const orderClaims = new Map(fallbackOrderClaimsMemory);

    if (adminClient) {
      try {
        const { data: logs, error } = await adminClient
          .from('admin_audit_logs')
          .select('target_type, target_id, details, created_at')
          .in('target_type', [
            FALLBACK_GUEST_ORDER_TARGET,
            FALLBACK_ORDER_SHIPPING_TARGET,
            FALLBACK_ORDER_VISUAL_TARGET,
            FALLBACK_ORDER_CLAIM_TARGET
          ])
          .order('created_at', { ascending: true })
          .limit(2000);

        if (!error && Array.isArray(logs)) {
          for (const entry of logs) {
            const targetType = String(entry?.target_type || '');
            const targetId = String(entry?.target_id || '').trim();
            const details = entry?.details && typeof entry.details === 'object' ? entry.details : null;
            if (!targetId || !details) continue;

            if (targetType === FALLBACK_GUEST_ORDER_TARGET) {
              guestOrders.set(targetId, { ...details, id: targetId });
            } else if (targetType === FALLBACK_ORDER_SHIPPING_TARGET) {
              const prev = shippingOverrides.get(targetId) || {};
              shippingOverrides.set(targetId, { ...prev, ...details });
            } else if (targetType === FALLBACK_ORDER_VISUAL_TARGET) {
              const prev = visualOverrides.get(targetId) || {};
              visualOverrides.set(targetId, { ...prev, ...details });
            } else if (targetType === FALLBACK_ORDER_CLAIM_TARGET && details.buyerId) {
              orderClaims.set(targetId, String(details.buyerId));
            }
          }
        }
      } catch {
        // Use in-memory store if audit log query is unavailable
      }
    }

    return { guestOrders, shippingOverrides, visualOverrides, orderClaims };
  }

  async function hydrateFallbackSellerLeads(adminClient, sellerId = '') {
    const leadsMap = new Map();
    for (const item of fallbackSellerLeadsMemory) {
      if (sellerId && String(item.seller_id || '') !== sellerId) continue;
      leadsMap.set(item.id, item);
    }

    if (adminClient) {
      try {
        const { data: logs, error } = await adminClient
          .from('admin_audit_logs')
          .select('target_id, details, created_at')
          .eq('target_type', FALLBACK_SELLER_LEAD_TARGET)
          .order('created_at', { ascending: false })
          .limit(2000);

        if (!error && Array.isArray(logs)) {
          for (const entry of logs) {
            const details = entry?.details && typeof entry.details === 'object' ? entry.details : null;
            if (!details) continue;
            if (sellerId && String(details.seller_id || '') !== sellerId) continue;
            const id = String(entry.target_id || details.id || '');
            if (id && !leadsMap.has(id)) {
              leadsMap.set(id, {
                id,
                seller_id: String(details.seller_id || ''),
                product_id: details.product_id || null,
                part_name: String(details.part_name || ''),
                lead_type: String(details.lead_type || ''),
                buyer_id: details.buyer_id || null,
                created_at: details.created_at || entry.created_at
              });
            }
          }
        }
      } catch {
        // Keep in-memory leads
      }
    }

    return Array.from(leadsMap.values());
  }

  function isDirectCheckoutListing(listing = {}) {
    if (!listing || typeof listing !== 'object') return false;
    const { partType } = parsePartCondition(listing);
    if (partType === 'new') return true;
    if (Boolean(listing.is_consumable ?? listing.isConsumable)) return true;
    return isConsumablePart(listing.part_name ?? listing.partName ?? '', listing.category ?? '');
  }

  async function resolveDirectCheckoutPackageSize(adminClient, governorate) {
    const destination = resolveGovernorate(governorate);
    if (!adminClient || !destination) return 'small';
    try {
      const { data: rates, error } = await adminClient
        .from('demo_shipping_rates')
        .select('package_size')
        .eq('governorate', destination.id);
      if (error || !Array.isArray(rates) || rates.length === 0) return 'small';
      const available = new Set(rates.map(r => r.package_size));
      for (const size of ['small', 'medium', 'large']) {
        if (available.has(size)) return size;
      }
      return 'small';
    } catch {
      return 'small';
    }
  }

  async function loadDirectCheckoutOrderMap(adminClient, rows = []) {
    const map = new Map();
    const listingIds = [...new Set(rows.map(r => r.listing_id || r.listingId).filter(Boolean))];
    const listingById = new Map();
    if (adminClient && listingIds.length > 0) {
      try {
        for (let offset = 0; offset < listingIds.length; offset += 100) {
          const { data } = await adminClient
            .from('listings')
            .select('id, part_type, condition, category, part_name')
            .in('id', listingIds.slice(offset, offset + 100));
          for (const item of Array.isArray(data) ? data : []) {
            listingById.set(item.id, item);
          }
        }
      } catch {
        // Ignore and fall back to part name heuristic
      }
    }
    for (const row of rows) {
      const id = row.id;
      const listing = listingById.get(row.listing_id || row.listingId);
      const isDirect = listing
        ? isDirectCheckoutListing(listing)
        : isConsumablePart(row.part_name ?? row.partName ?? '');
      map.set(id, isDirect);
    }
    return map;
  }

  async function loadBuyerOrderEnrichmentMap(adminClient, rows = []) {
    const map = new Map();
    const listingIds = [...new Set(rows.map(r => r.listing_id || r.listingId).filter(Boolean))];
    const sellerIds = [...new Set(rows.map(r => r.seller_id || r.sellerId).filter(Boolean))];
    const listingById = new Map();
    const sellerPhoneById = new Map();
    if (adminClient && listingIds.length > 0) {
      try {
        for (let offset = 0; offset < listingIds.length; offset += 100) {
          const { data } = await adminClient
            .from('listings')
            .select('id, part_type, condition, category, part_name, seller_contact')
            .in('id', listingIds.slice(offset, offset + 100));
          for (const item of Array.isArray(data) ? data : []) {
            listingById.set(item.id, item);
          }
        }
      } catch {
        // Ignore listing lookup fallback errors
      }
    }
    if (adminClient && sellerIds.length > 0) {
      try {
        for (let offset = 0; offset < sellerIds.length; offset += 100) {
          const { data } = await adminClient
            .from('seller_profiles')
            .select('id, phone')
            .in('id', sellerIds.slice(offset, offset + 100));
          for (const sp of Array.isArray(data) ? data : []) {
            const cleanPhone = String(sp?.phone || '').trim();
            if (sp?.id && cleanPhone) sellerPhoneById.set(String(sp.id), cleanPhone);
          }
        }
      } catch {
        // Ignore seller profile phone fallback errors
      }
    }
    for (const row of rows) {
      const id = row.id;
      const listing = listingById.get(row.listing_id || row.listingId) || null;
      const { partType } = listing ? parsePartCondition(listing) : { partType: 'used' };
      const category = String(listing?.category || '').trim();
      const partName = String(row.partName ?? row.part_name ?? listing?.part_name ?? '').trim();
      const isConsumable = Boolean(listing?.is_consumable ?? listing?.isConsumable) || isConsumablePart(partName, category);
      const isDirect = listing ? isDirectCheckoutListing(listing) : isConsumable;
      const sellerId = String(row.sellerId ?? row.seller_id ?? '').trim();
      const sellerPhone = String(
        row.sellerPhone || row.seller_phone || listing?.seller_contact || sellerPhoneById.get(sellerId) || ''
      ).trim();
      map.set(id, {
        directCheckout: isDirect,
        listingPartType: partType,
        listingCondition: String(listing?.condition || '').trim(),
        listingCategory: category,
        isConsumable,
        sellerPhone
      });
    }
    return map;
  }

  function normalizeOrderForApi(row = {}, { shippingOverride = null, visualOverride = null, claimedBuyerId = null, sellerPhone = '', listingPosition = '', directCheckout = null } = {}) {
    const orderStatus = String(row.status || 'pending').trim().toLowerCase() || 'pending';
    const mergedBuyerId = claimedBuyerId || row.buyer_id || row.buyerId || null;
    const rawShippingStatus = shippingOverride?.shippingStatus ?? shippingOverride?.shipping_status ?? row.shipping_status ?? row.shippingStatus;
    const shippingStatus = normalizeShippingStatus(rawShippingStatus, orderStatus);
    const trackingCode = String(
      shippingOverride?.trackingCode ?? shippingOverride?.tracking_code ?? row.tracking_code ?? row.trackingCode ?? ''
    ).trim();
    const monitoringNotes = String(
      shippingOverride?.monitoringNotes ?? shippingOverride?.monitoring_notes ?? row.monitoring_notes ?? row.monitoringNotes ?? ''
    ).trim();
    const governorate = String(
      shippingOverride?.governorate ?? row.governorate ?? ''
    ).trim();
    const addressNotes = String(
      shippingOverride?.addressNotes ?? shippingOverride?.address_notes ?? row.address_notes ?? row.addressNotes ?? ''
    ).trim();
    const buyerContact = String(row.buyer_contact ?? row.buyerContact ?? '').trim();
    const buyerPhoneNormalized = String(
      row.buyer_phone_normalized ?? row.buyerPhoneNormalized ?? normalizeEgyptianPhone(buyerContact)
    ).trim();
    const visualStatus = normalizeVisualStatus(
      visualOverride?.visualStatus ?? visualOverride?.visual_status ?? row.visual_status ?? row.visualStatus
    );
    const rawInspectionPhotos = visualOverride?.inspectionPhotos ?? visualOverride?.inspection_photos ?? row.inspection_photos ?? row.inspectionPhotos ?? [];
    const inspectionPhotos = sanitizeInspectionPhotoList(Array.isArray(rawInspectionPhotos) ? rawInspectionPhotos : []);
    const inspectionVideoUrl = sanitizeInspectionMediaUrl(
      visualOverride?.inspectionVideoUrl ?? visualOverride?.inspection_video_url ?? row.inspection_video_url ?? row.inspectionVideoUrl ?? '',
      { allowVideoDataUrl: true }
    );
    const workerName = String(
      visualOverride?.workerName ?? visualOverride?.worker_name ?? row.worker_name ?? row.workerName ?? ''
    ).trim();
    const visualUpdatedAt = visualOverride?.visualUpdatedAt ?? visualOverride?.visual_updated_at ?? row.visual_updated_at ?? row.visualUpdatedAt ?? null;
    const buyerDecisionAt = visualOverride?.buyerDecisionAt ?? visualOverride?.buyer_decision_at ?? row.buyer_decision_at ?? row.buyerDecisionAt ?? null;

    return {
      id: String(row.id || ''),
      orderNumber: String(row.order_number ?? row.orderNumber ?? '').trim(),
      listingId: String(row.listing_id ?? row.listingId ?? ''),
      sellerId: String(row.seller_id ?? row.sellerId ?? ''),
      buyerId: mergedBuyerId ? String(mergedBuyerId) : null,
      isGuestOrder: !mergedBuyerId,
      partName: String(row.part_name ?? row.partName ?? '').trim(),
      partNumber: '',
      priceType: row.price_type === 'trade' || row.priceType === 'trade' ? 'trade' : 'retail',
      cartGroupId: row.cart_group_id ?? row.cartGroupId ?? null,
      listingMake: String(row.listing_make ?? row.listingMake ?? '').trim(),
      listingModel: String(row.listing_model ?? row.listingModel ?? '').trim(),
      listingYear: String(row.listing_year ?? row.listingYear ?? '').trim(),
      listingEngineCC: normalizeEngineCC(row.listing_engine_cc ?? row.listingEngineCC ?? row.engine_cc ?? '') || null,
      listingPosition: String(listingPosition || row.listing_position || row.listingPosition || '').trim() || null,
      listingPrice: Number(row.listing_price ?? row.listingPrice ?? 0) || 0,
      sellerName: String(row.seller_name ?? row.sellerName ?? '').trim(),
      sellerPhone: String(sellerPhone || row.seller_phone || row.sellerPhone || '').trim(),
      quantity: Math.max(1, Number(row.quantity || 1)),
      buyerName: String(row.buyer_name ?? row.buyerName ?? '').trim(),
      buyerContact,
      buyerPhoneNormalized,
      governorate,
      addressNotes,
      status: orderStatus,
      shippingStatus,
      trackingCode,
      monitoringNotes,
      visualStatus,
      inspectionPhotos,
      inspectionVideoUrl,
      workerName,
      packageSize: normalizePackageSize(
        visualOverride?.packageSize ?? visualOverride?.package_size ?? row.package_size ?? row.packageSize ?? ''
      ) || null,
      visualUpdatedAt,
      buyerDecisionAt,
      captureTokenVersion: Math.max(
        Number(row.capture_token_version ?? row.captureTokenVersion ?? 0) || 0,
        Number(visualOverride?.captureTokenVersion ?? visualOverride?.capture_token_version ?? 0) || 0
      ),
      stockReserved: Boolean(row.stock_reserved ?? row.stockReserved ?? false),
      directCheckout: directCheckout !== null ? Boolean(directCheckout) : Boolean(row.directCheckout ?? row.direct_checkout ?? false),
      deliveredAt: row.delivered_at ?? row.deliveredAt ?? null,
      createdAt: row.created_at ?? row.createdAt ?? null,
      updatedAt: visualOverride?.updatedAt ?? shippingOverride?.updatedAt ?? row.updated_at ?? row.updatedAt ?? null
    };
  }

  function buildSellerQuoteLinkBundle(req, normalizedOrder, { sellerPhone = '', lang = 'ar' } = {}) {
    const cleanOrderId = String(normalizedOrder?.id || '').trim();
    if (!isValidUuid(cleanOrderId)) {
      return { sellerQuoteToken: '', sellerQuoteUrl: '', sellerWhatsAppUrl: '' };
    }
    const sellerQuoteToken = signOrderCapabilityToken({
      orderId: cleanOrderId,
      sellerId: String(normalizedOrder?.sellerId || ''),
      purpose: PROOF_TOKEN_PURPOSES.SELLER_QUOTE,
      tokenVersion: Number(normalizedOrder?.captureTokenVersion || 0) || 0,
      env
    });
    const origin = resolveSiteOrigin(req, env);
    const sellerQuoteUrl = `${origin}/order_capture?token=${encodeURIComponent(sellerQuoteToken)}`;
    const sellerWhatsAppUrl = buildSellerQuoteWhatsAppShareUrl({
      order: normalizedOrder,
      quoteUrl: sellerQuoteUrl,
      sellerPhone,
      lang
    });
    return { sellerQuoteToken, sellerQuoteUrl, sellerWhatsAppUrl };
  }

  function resolveWhatsAppRecipientDigits(rawPhone) {
    const raw = String(rawPhone || '').trim();
    if (!raw) return '';
    const normEg = normalizeEgyptianPhone(raw);
    if (/^01[0125]\d{8}$/.test(normEg)) {
      return `2${normEg}`;
    }
    const asciiDigits = raw
      .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0))
      .replace(/\D/g, '')
      .replace(/^00/, '');
    if (asciiDigits.length >= 10 && asciiDigits.length <= 15 && !asciiDigits.startsWith('0')) {
      return asciiDigits;
    }
    return '';
  }

  function isSafeHttpsWebhookUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return '';
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return '';
    }
    if (parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return '';
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return '';
    }
    if (/^(?:\d+|0x[0-9a-f]+)$/i.test(host)) return '';
    const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
      const octets = ipv4Match.slice(1).map(Number);
      if (octets.some(o => Number.isNaN(o) || o < 0 || o > 255)) return '';
      const [a, b] = octets;
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127) ||
        a >= 224
      ) {
        return '';
      }
    }
    if (host.includes(':')) {
      const lowerHex = host.toLowerCase();
      if (
        lowerHex === '::' ||
        lowerHex === '::1' ||
        lowerHex.startsWith('::ffff:') ||
        lowerHex.startsWith('fe80:') ||
        lowerHex.startsWith('fc') ||
        lowerHex.startsWith('fd')
      ) {
        return '';
      }
    }
    return parsed.href;
  }

  async function resolveSellerPhoneFromAuth(adminClient, sellerId, primaryPhone = '') {
    const direct = String(primaryPhone || '').trim();
    if (resolveWhatsAppRecipientDigits(direct)) return direct;
    if (!sellerId || typeof adminClient?.auth?.admin?.getUserById !== 'function') {
      return direct;
    }
    try {
      const { data } = await adminClient.auth.admin.getUserById(sellerId);
      const user = data?.user;
      const candidate = String(
        user?.phone ||
        user?.user_metadata?.phone ||
        user?.user_metadata?.whatsapp_phone ||
        user?.user_metadata?.contact_phone ||
        ''
      ).trim();
      if (resolveWhatsAppRecipientDigits(candidate)) return candidate;
    } catch {
      // Ignore auth user lookup errors
    }
    return direct;
  }

  async function dispatchSellerWhatsAppIfConfigured({
    sellerPhone = '',
    order = {},
    quoteUrl = '',
    whatsappShareUrl = '',
    customMessage = '',
    event = 'seller_instant_quote_request',
    lang = 'ar',
    templateParams = null
  } = {}) {
    const bodyText = String(
      customMessage || (quoteUrl ? formatSellerQuoteWhatsAppMessage({ order, quoteUrl, lang }) : '')
    ).trim();
    const toDigits = resolveWhatsAppRecipientDigits(
      sellerPhone || order?.sellerPhone || order?.sellerContact || ''
    );
    const hasSellerPhone = Boolean(toDigits);

    if (!bodyText) {
      return { attempted: false, sent: false, provider: 'none', reason: 'empty_message', hasSellerPhone };
    }
    if (!toDigits) {
      logger?.warn?.(JSON.stringify({
        level: 'warn',
        event: 'whatsapp_missing_seller_phone',
        orderId: order?.id || null
      }));
      return { attempted: false, sent: false, provider: 'none', reason: 'missing_seller_phone', hasSellerPhone: false };
    }

    const timeoutSignal = () => (
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(2500)
        : undefined
    );

    const apiToken = String(env.WHATSAPP_CLOUD_API_TOKEN || '').trim();
    const phoneNumberId = String(env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
    if (apiToken && phoneNumberId) {
      const templateName = String(env.WHATSAPP_CLOUD_TEMPLATE_NAME || '').trim();
      const templateLang = String(env.WHATSAPP_CLOUD_TEMPLATE_LANG || 'ar').trim() || 'ar';
      const endpoint = `https://graph.facebook.com/v20.0/${encodeURIComponent(phoneNumberId)}/messages`;

      let payload;
      if (templateName) {
        const vehicleText = [order?.listingMake, order?.listingModel, order?.listingYear].filter(Boolean).join(' ') || 'غير محدد';
        const priceNum = Number(order?.listingPrice || 0) || 0;
        const priceText = priceNum > 0 ? `${priceNum.toLocaleString('en-US')} ج.م` : 'مطلوب تسعير';
        const paramsList = Array.isArray(templateParams) && templateParams.length > 0
          ? templateParams
          : [
              order?.orderNumber || '—',
              order?.partName || 'قطعة غيار',
              vehicleText,
              priceText,
              quoteUrl || 'https://souqalasli.com/seller_dashboard'
            ];
        payload = {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: toDigits,
          type: 'template',
          template: {
            name: templateName,
            language: { code: templateLang },
            components: [{
              type: 'body',
              parameters: paramsList.map(v => ({ type: 'text', text: String(v || '—').slice(0, 500) }))
            }]
          }
        };
      } else {
        payload = {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: toDigits,
          type: 'text',
          text: {
            preview_url: true,
            body: bodyText
          }
        };
      }

      try {
        const waRes = await whatsappFetcher(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiToken}`
          },
          body: JSON.stringify(payload),
          signal: timeoutSignal()
        });
        if (waRes.ok) {
          return { attempted: true, sent: true, provider: 'meta_cloud', reason: 'sent', hasSellerPhone: true };
        }
        const errText = await waRes.text().catch(() => '');
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: 'whatsapp_cloud_dispatch_failed',
          status: waRes.status,
          orderId: order?.id || null,
          detail: errText.slice(0, 200)
        }));
        return { attempted: true, sent: false, provider: 'meta_cloud', reason: 'provider_error', hasSellerPhone: true };
      } catch (err) {
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: 'whatsapp_cloud_dispatch_error',
          orderId: order?.id || null,
          error: err?.message || String(err)
        }));
        return { attempted: true, sent: false, provider: 'meta_cloud', reason: 'provider_error', hasSellerPhone: true };
      }
    }

    const twilioSid = String(env.TWILIO_ACCOUNT_SID || '').trim();
    const twilioToken = String(env.TWILIO_AUTH_TOKEN || '').trim();
    const twilioFromRaw = String(env.TWILIO_WHATSAPP_FROM || '').trim();
    if (twilioSid && twilioToken && twilioFromRaw) {
      const fromValue = twilioFromRaw.startsWith('whatsapp:')
        ? twilioFromRaw
        : `whatsapp:+${twilioFromRaw.replace(/^\+/, '')}`;
      const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`;
      const formBody = new URLSearchParams({
        From: fromValue,
        To: `whatsapp:+${toDigits}`,
        Body: bodyText
      }).toString();
      const basicAuth = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');

      try {
        const waRes = await whatsappFetcher(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization: `Basic ${basicAuth}`
          },
          body: formBody,
          signal: timeoutSignal()
        });
        if (waRes.ok) {
          return { attempted: true, sent: true, provider: 'twilio', reason: 'sent', hasSellerPhone: true };
        }
        const errText = await waRes.text().catch(() => '');
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: 'whatsapp_twilio_dispatch_failed',
          status: waRes.status,
          orderId: order?.id || null,
          detail: errText.slice(0, 200)
        }));
        return { attempted: true, sent: false, provider: 'twilio', reason: 'provider_error', hasSellerPhone: true };
      } catch (err) {
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: 'whatsapp_twilio_dispatch_error',
          orderId: order?.id || null,
          error: err?.message || String(err)
        }));
        return { attempted: true, sent: false, provider: 'twilio', reason: 'provider_error', hasSellerPhone: true };
      }
    }

    const rawWebhookUrl = String(env.WHATSAPP_WEBHOOK_URL || '').trim();
    if (rawWebhookUrl) {
      const safeWebhookUrl = isSafeHttpsWebhookUrl(rawWebhookUrl);
      if (!safeWebhookUrl) {
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: 'whatsapp_webhook_unsafe_url',
          orderId: order?.id || null
        }));
        return { attempted: false, sent: false, provider: 'webhook', reason: 'unsafe_webhook_url', hasSellerPhone: true };
      }
      const webhookToken = String(env.WHATSAPP_WEBHOOK_TOKEN || '').trim();
      const headers = { 'Content-Type': 'application/json' };
      if (webhookToken) headers.Authorization = `Bearer ${webhookToken}`;

      try {
        const waRes = await whatsappFetcher(safeWebhookUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            event,
            to: `+${toDigits}`,
            toDigits,
            orderNumber: order?.orderNumber || '',
            partName: order?.partName || '',
            quoteUrl: quoteUrl || '',
            whatsappShareUrl: whatsappShareUrl || '',
            message: bodyText,
            order: {
              id: order?.id || null,
              orderNumber: order?.orderNumber || '',
              partName: order?.partName || '',
              listingMake: order?.listingMake || '',
              listingModel: order?.listingModel || '',
              listingYear: order?.listingYear || '',
              quantity: Number(order?.quantity || 1) || 1,
              governorate: order?.governorate || '',
              listingPrice: Number(order?.listingPrice || 0) || 0
            }
          }),
          signal: timeoutSignal()
        });
        if (waRes.ok) {
          return { attempted: true, sent: true, provider: 'webhook', reason: 'sent', hasSellerPhone: true };
        }
        const errText = await waRes.text().catch(() => '');
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: 'whatsapp_webhook_dispatch_failed',
          status: waRes.status,
          orderId: order?.id || null,
          detail: errText.slice(0, 200)
        }));
        return { attempted: true, sent: false, provider: 'webhook', reason: 'provider_error', hasSellerPhone: true };
      } catch (err) {
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: 'whatsapp_webhook_dispatch_error',
          orderId: order?.id || null,
          error: err?.message || String(err)
        }));
        return { attempted: true, sent: false, provider: 'webhook', reason: 'provider_error', hasSellerPhone: true };
      }
    }

    logger?.info?.(JSON.stringify({
      level: 'info',
      event: 'whatsapp_provider_unconfigured',
      orderId: order?.id || null
    }));
    return { attempted: false, sent: false, provider: 'none', reason: 'provider_not_configured', hasSellerPhone: true };
  }

  async function resolveVerifiedBuyerPhones(claims, adminClient) {
    const phones = new Set();
    const emailPhone = extractVerifiedPhoneFromBuyerEmail(claims?.email || '');
    if (emailPhone.length >= 7) {
      phones.add(emailPhone);
    }
    if (adminClient && claims?.uid) {
      try {
        const { data: profile } = await adminClient
          .from('buyer_profiles')
          .select('phone')
          .eq('id', claims.uid)
          .maybeSingle();
        const profilePhone = normalizeEgyptianPhone(profile?.phone || '');
        if (profilePhone.length >= 7) {
          phones.add(profilePhone);
        }
      } catch {
        // Ignore profile lookup errors
      }
    }
    return Array.from(phones);
  }

  async function claimGuestOrdersForVerifiedBuyer(claims, adminClient) {
    const verifiedPhones = await resolveVerifiedBuyerPhones(claims, adminClient);
    if (!claims?.uid || verifiedPhones.length === 0) {
      return { claimedCount: 0, verifiedPhones };
    }

    let claimedCount = 0;

    // 1. Claim unclaimed rows in public.orders
    if (adminClient) {
      try {
        const { data: guestRows, error: selectErr } = await adminClient
          .from('orders')
          .select('id, buyer_contact, buyer_phone_normalized')
          .is('buyer_id', null)
          .limit(500);

        if (!selectErr && Array.isArray(guestRows) && guestRows.length > 0) {
          const matchedIds = guestRows
            .filter(row => {
              const candidate = row.buyer_phone_normalized || row.buyer_contact || '';
              return verifiedPhones.some(vp => phonesMatch(vp, candidate));
            })
            .map(row => row.id);

          if (matchedIds.length > 0) {
            const { error: updateErr } = await adminClient
              .from('orders')
              .update({
                buyer_id: claims.uid,
                updated_at: new Date().toISOString()
              })
              .in('id', matchedIds)
              .is('buyer_id', null);

            if (!updateErr) {
              claimedCount += matchedIds.length;
            }
          }
        }
      } catch {
        // Fall through to fallback store claiming
      }
    }

    // 2. Claim unclaimed records in fallback guest order store
    const { guestOrders, orderClaims } = await hydrateFallbackOrderStore(adminClient);
    for (const [orderId, record] of guestOrders.entries()) {
      const existingOwner = orderClaims.get(orderId) || record.buyer_id || record.buyerId || null;
      if (existingOwner) continue;
      const candidate = record.buyer_phone_normalized || record.buyer_contact || '';
      if (!verifiedPhones.some(vp => phonesMatch(vp, candidate))) continue;

      fallbackOrderClaimsMemory.set(orderId, claims.uid);
      if (fallbackGuestOrdersMemory.has(orderId)) {
        const existing = fallbackGuestOrdersMemory.get(orderId);
        fallbackGuestOrdersMemory.set(orderId, { ...existing, buyer_id: claims.uid });
      }
      claimedCount += 1;

      if (adminClient) {
        await writeAdminAuditLog(
          adminClient,
          {
            adminId: claims.uid,
            adminEmail: String(claims.email || 'buyer@souqalasli.com'),
            action: 'order.claim_guest',
            targetType: FALLBACK_ORDER_CLAIM_TARGET,
            targetId: orderId,
            details: { buyerId: claims.uid, claimedAt: new Date().toISOString() }
          },
          { logger }
        );
      }
    }

    return { claimedCount, verifiedPhones };
  }

  // POST /api/orders/request — Zero-login (or authenticated buyer) purchase order request
  instance.post('/api/orders/request', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const validation = validateGuestOrderPayload(req.body || {});
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(503).json({ error: 'خدمة تسجيل الطلبات غير مهيأة حاليًا.' });
      return;
    }

    const claims = await tryAuthenticateOptionalUser(req);
    const verifiedBuyerId = claims?.uid || null;
    if (!verifiedBuyerId) {
      res.status(401).json({ error: 'يجب تسجيل الدخول بحساب المشتري لإرسال طلب الشراء ومعاينة الصور.' });
      return;
    }
    const idempotencyKey = String(req.headers['idempotency-key'] || '').trim();
    const payload = validation.value;

    if (idempotencyKey && verifiedBuyerId) {
      const cacheKey = `${verifiedBuyerId}:${idempotencyKey}`;
      const cached = orderIdempotencyCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        res.status(201).json(cached.response);
        return;
      }
    }

    try {
      const { data: listing, error: listingErr } = await adminClient
        .from('listings')
        .select('*')
        .eq('id', payload.listingId)
        .maybeSingle();

      if (listingErr) {
        throw listingErr;
      }
      if (!listing) {
        res.status(404).json({ error: 'القطعة المطلوبة غير موجودة أو تم حذفها.' });
        return;
      }
      if (String(listing.status || '').toLowerCase() !== 'approved' || listing.is_available === false) {
        res.status(400).json({ error: 'هذه القطعة غير متاحة للطلب حاليًا.' });
        return;
      }
      if (listing.track_inventory) {
        const qty = Number(listing.quantity ?? 0);
        const reserved = Number(listing.reserved_quantity ?? 0);
        if (Math.max(0, qty - reserved) < payload.quantity) {
          res.status(400).json({ error: 'الكمية المطلوبة غير متوفرة حاليًا في مخزون التاجر.' });
          return;
        }
      }

      if (verifiedBuyerId && String(listing.seller_id) === String(verifiedBuyerId)) {
        res.status(400).json({ error: 'لا يمكنك إرسال طلب شراء على قطعة مملوكة لحسابك.' });
        return;
      }

      const listingNormCC = normalizeEngineCC(listing.engine_cc ?? listing.engineCC ?? '');
      const listingSpecificCC = listingNormCC && listingNormCC !== 'all' ? listingNormCC : null;
      const effectiveEngineCC = payload.engineCC || listingSpecificCC || null;
      if (isListingEngineCCSensitive(listing) && !effectiveEngineCC) {
        res.status(400).json({ error: 'هذه القطعة تتأثر بسعة المحرك — يرجى تحديد سعة محرك سيارتك (CC) قبل إتمام الطلب.' });
        return;
      }

      // Check seller profile verification & suspension status
      const { data: sellerProfile } = await adminClient
        .from('seller_profiles')
        .select('id, store_name, phone, is_verified, is_suspended')
        .eq('id', listing.seller_id)
        .maybeSingle();

      if (sellerProfile && (sellerProfile.is_suspended || sellerProfile.is_verified === false)) {
        res.status(403).json({ error: 'حساب هذا التاجر غير متاح حاليًا لاستقبال الطلبات.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const orderNumber = generateOrderNumber(listing.seller_id);
      const sellerName = String(listing.seller_name || sellerProfile?.store_name || 'تاجر معتمد').trim();
      const sellerPhone = await resolveSellerPhoneFromAuth(
        adminClient,
        listing.seller_id,
        String(listing.seller_contact || sellerProfile?.phone || '').trim()
      );

      // Trade pricing: only workshop/trader buyer accounts, never own listing.
      // Resolved server-side from the private table; client price is ignored.
      let buyerAccountType = 'buyer';
      let tradePriceValue = null;
      try {
        const { data: buyerProfileRow } = await adminClient
          .from('buyer_profiles').select('account_type').eq('id', verifiedBuyerId).maybeSingle();
        buyerAccountType = String(buyerProfileRow?.account_type || 'buyer');
        if (isTradeAccount(buyerAccountType)) {
          const { data: tradeRow } = await adminClient
            .from('listing_trade_prices').select('trade_price')
            .eq('listing_id', listing.id).maybeSingle();
          tradePriceValue = tradeRow?.trade_price ?? null;
        }
      } catch {
        // Pre-migration 038: retail pricing exactly as before.
        buyerAccountType = 'buyer';
        tradePriceValue = null;
      }
      const resolvedPrice = resolveListingPrice(
        { price: listing.price, tradePrice: tradePriceValue, sellerId: listing.seller_id },
        { accountType: buyerAccountType, buyerId: verifiedBuyerId }
      );
      const hasUnitPrice = (Number(resolvedPrice.price || 0) || 0) > 0;
      const directCheckout = hasUnitPrice && isDirectCheckoutListing(listing);
      const fullInsertRow = {
        order_number: orderNumber,
        listing_id: listing.id,
        seller_id: listing.seller_id,
        buyer_id: verifiedBuyerId,
        part_name: String(listing.part_name || 'قطعة غيار أصلية').slice(0, 200),
        part_number: '',
        listing_make: String(listing.make || '').slice(0, 100),
        listing_model: String(listing.model || '').slice(0, 100),
        listing_year: String(listing.year || '').slice(0, 40),
        listing_engine_cc: effectiveEngineCC,
        listing_price: Number(resolvedPrice.price || 0) || 0,
        price_type: resolvedPrice.priceType,
        cart_group_id: payload.cartGroupId || null,
        seller_name: sellerName.slice(0, 200),
        quantity: payload.quantity,
        buyer_name: payload.buyerName,
        buyer_contact: payload.buyerContact,
        buyer_phone_normalized: payload.buyerPhoneNormalized,
        governorate: payload.governorate,
        address_notes: payload.addressNotes,
        status: directCheckout ? 'accepted' : 'pending',
        shipping_status: directCheckout ? 'ready_for_pickup' : 'pending_confirmation',
        tracking_code: '',
        monitoring_notes: '',
        visual_status: directCheckout ? 'buyer_approved' : 'awaiting_capture',
        inspection_photos: [],
        inspection_video_url: '',
        worker_name: '',
        stock_reserved: false,
        ...(directCheckout ? { buyer_decision_at: nowIso } : {})
      };

      let { data: insertedOrder, error: insertErr } = await adminClient
        .from('orders')
        .insert(fullInsertRow)
        .select('*')
        .single();

      // If migration 038 (price_type/cart_group_id) is pending, retry without them
      if (insertErr && (insertErr.code === '42703' || insertErr.code === 'PGRST204')
        && /price_type|cart_group_id/.test(String(insertErr.message || '').toLowerCase())) {
        const { price_type: _omitPt, cart_group_id: _omitCg, ...rowWithoutWorkshop } = fullInsertRow;
        ({ data: insertedOrder, error: insertErr } = await adminClient
          .from('orders')
          .insert(rowWithoutWorkshop)
          .select('*')
          .single());
        if (!insertErr && insertedOrder) {
          insertedOrder.price_type = fullInsertRow.price_type;
          insertedOrder.cart_group_id = fullInsertRow.cart_group_id;
        }
      }

      // If migration 022 (visual proof columns) is pending, retry cleanly without visual proof columns
      if (insertErr && isMissingVisualProofColumnsError(insertErr)) {
        const {
          visual_status: _omitVs,
          inspection_photos: _omitIp,
          inspection_video_url: _omitIv,
          worker_name: _omitWn,
          ...rowWithoutVisual
        } = fullInsertRow;
        ({ data: insertedOrder, error: insertErr } = await adminClient
          .from('orders')
          .insert(rowWithoutVisual)
          .select('*')
          .single());
      }

      // If only migration 021 (listing_engine_cc) is pending, retry cleanly without listing_engine_cc
      if (insertErr && (insertErr.code === '42703' || insertErr.code === 'PGRST204') && String(insertErr.message || '').toLowerCase().includes('listing_engine_cc')) {
        const {
          listing_engine_cc: _omitCC,
          visual_status: _omitVs2,
          inspection_photos: _omitIp2,
          inspection_video_url: _omitIv2,
          worker_name: _omitWn2,
          ...rowWithoutEngineCC
        } = fullInsertRow;
        ({ data: insertedOrder, error: insertErr } = await adminClient
          .from('orders')
          .insert(rowWithoutEngineCC)
          .select('*')
          .single());
        if (!insertErr && insertedOrder && fullInsertRow.listing_engine_cc) {
          insertedOrder.listing_engine_cc = fullInsertRow.listing_engine_cc;
        }
      }

      if (!insertErr && insertedOrder) {
        if (directCheckout) {
          const packageSize = await resolveDirectCheckoutPackageSize(adminClient, payload.governorate);
          try {
            const { error: initErr } = await adminClient.rpc('demo_init_direct_checkout', {
              p_order_id: insertedOrder.id,
              p_package_size: packageSize,
              p_reserve_stock: Boolean(listing.track_inventory)
            });
            if (initErr) {
              logger?.warn?.(`demo_init_direct_checkout warning: ${initErr.message || initErr}`);
            } else if (listing.track_inventory) {
              insertedOrder.stock_reserved = true;
            }
          } catch (initCatchErr) {
            logger?.warn?.(`demo_init_direct_checkout error: ${initCatchErr?.message || initCatchErr}`);
          }
        }
        const normalizedOrder = normalizeOrderForApi(insertedOrder, {
          sellerPhone,
          listingPosition: String(listing.position || '').trim(),
          directCheckout
        });
        const { sellerQuoteUrl, sellerWhatsAppUrl } = buildSellerQuoteLinkBundle(req, normalizedOrder, { sellerPhone });
        const whatsappNotification = await dispatchSellerWhatsAppIfConfigured({
          sellerPhone,
          order: normalizedOrder,
          quoteUrl: sellerQuoteUrl,
          whatsappShareUrl: sellerWhatsAppUrl
        });
        const orderResponse = {
          order: normalizedOrder,
          sellerQuoteUrl,
          sellerWhatsAppUrl,
          whatsappNotification,
          ...(directCheckout ? { proofUrl: `/order_proof?orderId=${encodeURIComponent(insertedOrder.id)}` } : {})
        };
        if (idempotencyKey && verifiedBuyerId) {
          const cacheKey = `${verifiedBuyerId}:${idempotencyKey}`;
          orderIdempotencyCache.set(cacheKey, {
            response: orderResponse,
            expiresAt: Date.now() + ORDER_IDEMPOTENCY_TTL_MS
          });
        }
        res.status(201).json(orderResponse);
        return;
      }

      if (!isMissingOrderShippingSchemaError(insertErr)) {
        throw insertErr;
      }

      // Graceful compatibility when migration 020 has not yet been applied in remote DB
      if (verifiedBuyerId) {
        const legacyInsertRow = {
          order_number: orderNumber,
          listing_id: listing.id,
          seller_id: listing.seller_id,
          buyer_id: verifiedBuyerId,
          part_name: fullInsertRow.part_name,
          part_number: fullInsertRow.part_number,
          listing_make: fullInsertRow.listing_make,
          listing_model: fullInsertRow.listing_model,
          listing_year: fullInsertRow.listing_year,
          listing_price: fullInsertRow.listing_price,
          seller_name: fullInsertRow.seller_name,
          quantity: fullInsertRow.quantity,
          buyer_name: fullInsertRow.buyer_name,
          buyer_contact: fullInsertRow.buyer_contact,
          status: 'pending',
          stock_reserved: false
        };
        const { data: legacyOrder, error: legacyErr } = await adminClient
          .from('orders')
          .insert(legacyInsertRow)
          .select('*')
          .single();

        if (!legacyErr && legacyOrder) {
          const override = {
            governorate: payload.governorate,
            addressNotes: payload.addressNotes,
            shippingStatus: 'pending_confirmation',
            trackingCode: '',
            monitoringNotes: '',
            updatedAt: nowIso
          };
          fallbackShippingOverridesMemory.set(legacyOrder.id, override);
          await writeAdminAuditLog(
            adminClient,
            {
              adminId: verifiedBuyerId,
              adminEmail: String(optionalClaims?.email || 'buyer@souqalasli.com'),
              action: 'order.shipping_meta',
              targetType: FALLBACK_ORDER_SHIPPING_TARGET,
              targetId: legacyOrder.id,
              details: override
            },
            { logger }
          );
          const normalizedLegacy = normalizeOrderForApi(legacyOrder, { shippingOverride: override, sellerPhone });
          const { sellerQuoteUrl, sellerWhatsAppUrl } = buildSellerQuoteLinkBundle(req, normalizedLegacy, { sellerPhone });
          const whatsappNotification = await dispatchSellerWhatsAppIfConfigured({
            sellerPhone,
            order: normalizedLegacy,
            quoteUrl: sellerQuoteUrl,
            whatsappShareUrl: sellerWhatsAppUrl
          });
          const legacyResponse = {
            order: normalizedLegacy,
            sellerQuoteUrl,
            sellerWhatsAppUrl,
            whatsappNotification
          };
          res.status(201).json(legacyResponse);
          if (idempotencyKey && verifiedBuyerId) {
            const cacheKey = `${verifiedBuyerId}:${idempotencyKey}`;
            orderIdempotencyCache.set(cacheKey, {
              response: legacyResponse,
              expiresAt: Date.now() + ORDER_IDEMPOTENCY_TTL_MS
            });
          }
          return;
        }
      }

      // Guest order fallback persistence (when orders.buyer_id still has NOT NULL constraint in unmigrated DB)
      const fallbackId = crypto.randomUUID();
      const fallbackRecord = {
        ...fullInsertRow,
        id: fallbackId,
        seller_phone: sellerPhone,
        created_at: nowIso,
        updated_at: nowIso
      };
      fallbackGuestOrdersMemory.set(fallbackId, fallbackRecord);

      await writeAdminAuditLog(
        adminClient,
        {
          adminId: listing.seller_id,
          adminEmail: 'guest-order@souqalasli.com',
          action: 'order.guest_create',
          targetType: FALLBACK_GUEST_ORDER_TARGET,
          targetId: fallbackId,
          details: fallbackRecord
        },
        { logger }
      );

      const normalizedFallback = normalizeOrderForApi(fallbackRecord, { sellerPhone });
      const { sellerQuoteUrl, sellerWhatsAppUrl } = buildSellerQuoteLinkBundle(req, normalizedFallback, { sellerPhone });
      const whatsappNotification = await dispatchSellerWhatsAppIfConfigured({
        sellerPhone,
        order: normalizedFallback,
        quoteUrl: sellerQuoteUrl,
        whatsappShareUrl: sellerWhatsAppUrl
      });
      const fallbackResponse = {
        order: normalizedFallback,
        sellerQuoteUrl,
        sellerWhatsAppUrl,
        whatsappNotification
      };
      res.status(201).json(fallbackResponse);
      if (idempotencyKey && verifiedBuyerId) {
        const cacheKey = `${verifiedBuyerId}:${idempotencyKey}`;
        orderIdempotencyCache.set(cacheKey, {
          response: fallbackResponse,
          expiresAt: Date.now() + ORDER_IDEMPOTENCY_TTL_MS
        });
      }
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'order_request_create_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تسجيل طلب الشراء حاليًا. يرجى المحاولة مرة أخرى.' });
    }
  }));

  // POST /api/leads — Non-blocking silent lead tracking (WhatsApp & Direct Call)
  instance.post('/api/leads', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'Request origin is not allowed.' });
      return;
    }

    const validation = validateLeadPayload(req.body || {});
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    const optionalClaims = await tryAuthenticateOptionalUser(req);
    const leadId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const record = {
      id: leadId,
      seller_id: validation.value.sellerId,
      product_id: validation.value.productId,
      part_name: validation.value.partName,
      lead_type: validation.value.leadType,
      buyer_id: optionalClaims?.uid || null,
      created_at: nowIso
    };

    if (adminClient) {
      try {
        const { error: insertErr } = await adminClient
          .from('seller_leads')
          .insert({
            seller_id: record.seller_id,
            product_id: record.product_id,
            part_name: record.part_name,
            lead_type: record.lead_type,
            buyer_id: record.buyer_id
          });

        if (insertErr) {
          if (isMissingOrderShippingSchemaError(insertErr)) {
            fallbackSellerLeadsMemory.push(record);
            if (fallbackSellerLeadsMemory.length > 2000) fallbackSellerLeadsMemory.shift();
            await writeAdminAuditLog(
              adminClient,
              {
                adminId: record.seller_id,
                adminEmail: 'lead-tracker@souqalasli.com',
                action: `lead.${record.lead_type}`,
                targetType: FALLBACK_SELLER_LEAD_TARGET,
                targetId: leadId,
                details: record
              },
              { logger }
            );
          } else {
            logger?.warn?.(JSON.stringify({
              level: 'warn',
              event: 'seller_lead_insert_warn',
              error: insertErr.message
            }));
          }
        }
      } catch {
        fallbackSellerLeadsMemory.push(record);
      }
    } else {
      fallbackSellerLeadsMemory.push(record);
    }

    res.status(202).json({ ok: true, leadType: record.lead_type });
  }));

  // POST /api/buyer/claim-guest-orders — Links any prior guest orders matching the buyer's verified phone
  instance.post('/api/buyer/claim-guest-orders', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    try {
      const result = await claimGuestOrdersForVerifiedBuyer(ctx.claims, adminClient);
      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        claimedCount: result.claimedCount,
        verifiedPhone: result.verifiedPhones[0] || ''
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'buyer_claim_guest_orders_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر ربط طلباتك السابقة حاليًا.' });
    }
  }));

  // GET /api/buyer/orders — Auto-claims matching guest orders & returns buyer's full order history
  instance.get('/api/buyer/orders', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    try {
      const claimResult = await claimGuestOrdersForVerifiedBuyer(ctx.claims, adminClient);
      const { guestOrders, shippingOverrides, visualOverrides, orderClaims } = await hydrateFallbackOrderStore(adminClient);

      const { data: dbOrders, error: dbErr } = await adminClient
        .from('orders')
        .select('*')
        .eq('buyer_id', ctx.claims.uid)
        .order('created_at', { ascending: false })
        .limit(500);

      if (dbErr) {
        throw dbErr;
      }

      const byId = new Map();
      for (const row of Array.isArray(dbOrders) ? dbOrders : []) {
        byId.set(row.id, normalizeOrderForApi(row, {
          shippingOverride: shippingOverrides.get(row.id) || null,
          visualOverride: visualOverrides.get(row.id) || null
        }));
      }

      for (const [orderId, record] of guestOrders.entries()) {
        const ownerId = orderClaims.get(orderId) || record.buyer_id || record.buyerId || null;
        if (String(ownerId || '') !== String(ctx.claims.uid)) continue;
        if (byId.has(orderId)) continue;
        byId.set(orderId, normalizeOrderForApi(record, {
          shippingOverride: shippingOverrides.get(orderId) || null,
          visualOverride: visualOverrides.get(orderId) || null,
          claimedBuyerId: ctx.claims.uid
        }));
      }

      const merged = Array.from(byId.values()).sort((a, b) => {
        const ta = new Date(a.createdAt || 0).getTime();
        const tb = new Date(b.createdAt || 0).getTime();
        return tb - ta;
      });
      const enrichmentMap = await loadBuyerOrderEnrichmentMap(adminClient, merged);
      merged.forEach(order => {
        const meta = enrichmentMap.get(order.id);
        if (!meta) return;
        order.directCheckout = Boolean(meta.directCheckout);
        order.listingPartType = meta.listingPartType;
        order.listingCondition = meta.listingCondition;
        order.listingCategory = meta.listingCategory;
        order.isConsumable = Boolean(meta.isConsumable);
        if (meta.sellerPhone && !order.sellerPhone) {
          order.sellerPhone = meta.sellerPhone;
        }
      });
      if (demoCheckoutEnabled) {
        const manualCheckout = await loadManualCheckoutSummaries(adminClient, merged.map(order => order.id));
        merged.forEach(order => { order.manualCheckout = manualCheckout.get(order.id) || null; });
      }

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        orders: merged,
        claimedCount: claimResult.claimedCount
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'buyer_orders_load_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تحميل طلبات الشراء حاليًا.' });
    }
  }));

  // GET /api/seller/roi-stats — Authenticated seller's current-month ROI counts (Orders, WhatsApp, Direct Calls)
  instance.get('/api/seller/roi-stats', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const sellerId = ctx.claims.uid;

    try {
      const { guestOrders, shippingOverrides, visualOverrides, orderClaims } = await hydrateFallbackOrderStore(adminClient);

      const { data: dbOrders, error: ordersErr } = await adminClient
        .from('orders')
        .select('*')
        .eq('seller_id', sellerId)
        .order('created_at', { ascending: false })
        .limit(1000);

      if (ordersErr) {
        throw ordersErr;
      }

      const dbOrderIds = new Set((dbOrders || []).map(r => r.id));
      const extraOrders = [];
      for (const [orderId, record] of guestOrders.entries()) {
        if (String(record.seller_id || '') !== String(sellerId)) continue;
        if (dbOrderIds.has(orderId)) continue;
        extraOrders.push(normalizeOrderForApi(record, {
          shippingOverride: shippingOverrides.get(orderId) || null,
          visualOverride: visualOverrides.get(orderId) || null,
          claimedBuyerId: orderClaims.get(orderId) || record.buyer_id || null
        }));
      }

      let dbLeads = [];
      try {
        const { data: leadRows, error: leadsErr } = await adminClient
          .from('seller_leads')
          .select('id, seller_id, lead_type, created_at')
          .eq('seller_id', sellerId)
          .order('created_at', { ascending: false })
          .limit(2000);
        if (!leadsErr && Array.isArray(leadRows)) {
          dbLeads = leadRows;
        } else if (leadsErr && !isMissingOrderShippingSchemaError(leadsErr)) {
          throw leadsErr;
        }
      } catch (leadQueryErr) {
        if (!isMissingOrderShippingSchemaError(leadQueryErr)) {
          throw leadQueryErr;
        }
      }

      const fallbackLeads = await hydrateFallbackSellerLeads(adminClient, sellerId);
      const allLeadsMap = new Map();
      for (const l of [...dbLeads, ...fallbackLeads]) {
        if (l?.id) allLeadsMap.set(l.id, l);
      }

      const allSellerOrders = [
        ...(Array.isArray(dbOrders) ? dbOrders : []),
        ...extraOrders.map(o => ({ id: o.id, created_at: o.createdAt }))
      ];

      const stats = computeMonthlySellerRoi({
        orders: allSellerOrders,
        leads: Array.from(allLeadsMap.values())
      });

      // Real listing views (migration 038); empty summary pre-migration.
      let viewStats = { ...summarizeListingViews([]), pendingMigration: true };
      try {
        const since = new Date();
        since.setUTCDate(since.getUTCDate() - 90);
        const { data: viewRows, error: viewsErr } = await adminClient
          .from('listing_views')
          .select('listing_id, view_date')
          .eq('seller_id', sellerId)
          .gte('view_date', since.toISOString().slice(0, 10))
          .limit(20000);
        if (!viewsErr) viewStats = summarizeListingViews(viewRows || []);
      } catch {
        // keep empty summary
      }
      const monthStart = new Date();
      monthStart.setUTCDate(1);
      const monthStartDay = monthStart.toISOString().slice(0, 10);
      viewStats.viewsThisMonth = (viewStats.trend || [])
        .filter(entry => entry.date >= monthStartDay)
        .reduce((sum, entry) => sum + entry.views, 0);

      const shippingMetaByOrderId = {};
      for (const [orderId, override] of shippingOverrides.entries()) {
        shippingMetaByOrderId[orderId] = {
          governorate: override.governorate || '',
          addressNotes: override.addressNotes || '',
          shippingStatus: normalizeShippingStatus(override.shippingStatus),
          trackingCode: override.trackingCode || ''
        };
      }

      const visualMetaByOrderId = {};
      const manualCheckout = await loadManualCheckoutSummaries(adminClient, (dbOrders || []).map(order => order.id));
      const directCheckoutMap = await loadDirectCheckoutOrderMap(adminClient, [...(dbOrders || []), ...extraOrders]);
      for (const row of Array.isArray(dbOrders) ? dbOrders : []) {
        const normalized = normalizeOrderForApi(row, {
          visualOverride: visualOverrides.get(row.id) || null,
          directCheckout: Boolean(directCheckoutMap.get(row.id))
        });
        visualMetaByOrderId[row.id] = {
          manualCheckout: manualCheckout.get(row.id) || null,
          directCheckout: normalized.directCheckout,
          visualStatus: normalized.visualStatus,
          inspectionPhotos: normalized.inspectionPhotos,
          inspectionVideoUrl: normalized.inspectionVideoUrl,
          workerName: normalized.workerName,
          visualUpdatedAt: normalized.visualUpdatedAt,
          buyerDecisionAt: normalized.buyerDecisionAt
        };
      }
      for (const extra of extraOrders) {
        visualMetaByOrderId[extra.id] = {
          directCheckout: Boolean(directCheckoutMap.get(extra.id)),
          visualStatus: extra.visualStatus,
          inspectionPhotos: extra.inspectionPhotos,
          inspectionVideoUrl: extra.inspectionVideoUrl,
          workerName: extra.workerName,
          visualUpdatedAt: extra.visualUpdatedAt,
          buyerDecisionAt: extra.buyerDecisionAt
        };
      }

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        ...stats,
        viewStats,
        extraOrders,
        shippingMetaByOrderId,
        visualMetaByOrderId
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_roi_stats_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تحميل إحصائيات الشهر حاليًا.' });
    }
  }));

  // ---------------------------------------------------------------------------
  // Option 2 Pre-Dispatch Visual Proof APIs:
  // - Seller generates passwordless worker capture link & buyer proof link
  // - Worker opens tokenized capture link without login, uploads unit photos/video
  // - Buyer inspects exact unit before shipping & approves or requests reshoot
  // - Seller may optionally promote an inspection photo to the parent listing
  // ---------------------------------------------------------------------------

  async function findOrderWithVisualContext(adminClient, orderId) {
    const { guestOrders, shippingOverrides, visualOverrides, orderClaims } = await hydrateFallbackOrderStore(adminClient);
    let dbOrder = null;
    if (adminClient) {
      const { data, error } = await adminClient
        .from('orders')
        .select('*')
        .eq('id', orderId)
        .maybeSingle();
      if (error && !isMissingOrderShippingSchemaError(error)) {
        throw error;
      }
      if (data) dbOrder = data;
    }
    const fallbackOrder = guestOrders.get(orderId) || null;
    const rawOrder = dbOrder || fallbackOrder;
    if (!rawOrder) return null;

    let listingPosition = '';
    let directCheckout = isConsumablePart(rawOrder.part_name ?? '');
    if (adminClient && rawOrder.listing_id) {
      try {
        const { data: listingRow } = await adminClient
          .from('listings')
          .select('position, part_type, condition, category, part_name')
          .eq('id', rawOrder.listing_id)
          .maybeSingle();
        if (listingRow) {
          if (listingRow.position) listingPosition = String(listingRow.position).trim();
          directCheckout = isDirectCheckoutListing(listingRow);
        }
      } catch {
        // Optional enrichment
      }
    }

    return {
      dbOrder,
      rawOrder,
      shippingOverride: shippingOverrides.get(orderId) || null,
      visualOverride: visualOverrides.get(orderId) || null,
      claimedBuyerId: orderClaims.get(orderId) || rawOrder.buyer_id || null,
      listingPosition,
      directCheckout
    };
  }


  // --- Capture-link hardening (H4) -------------------------------------------
  // Effective revocation version: the orders.capture_token_version column once
  // migration 034 is applied, or the fallback visual override before that
  // (max of both, so revocation works pre-migration and survives it).
  function effectiveCaptureTokenVersion(found) {
    return Math.max(
      Number(found?.rawOrder?.capture_token_version ?? found?.rawOrder?.captureTokenVersion ?? 0) || 0,
      Number(found?.visualOverride?.captureTokenVersion ?? found?.visualOverride?.capture_token_version ?? 0) || 0
    );
  }

  function captureTokenMatchesOrder(verified, found) {
    if (!verified?.valid || !found?.rawOrder) return false;
    const orderSellerId = String(found.rawOrder.seller_id ?? found.rawOrder.sellerId ?? '');
    if (!orderSellerId || String(verified.payload.sellerId || '') !== orderSellerId) return false;
    return Number(verified.payload.tokenVersion || 0) === effectiveCaptureTokenVersion(found);
  }

  // Exact public URL prefixes this server hands out from the presign endpoint,
  // bound to this order's object key. Anything else submitted as inspection
  // media is rejected (see isAllowedInspectionSubmissionMediaUrl).
  function captureMediaPolicy(orderId, existingOrder = {}) {
    const allowedUrlPrefixes = [
      `${publicSupabaseConfig.supabaseUrl}/storage/v1/object/public/order-inspection-media/order-proofs/${orderId}/`
    ];
    if (mediaStorageConfig.s3?.publicBaseUrl) {
      allowedUrlPrefixes.push(`${mediaStorageConfig.s3.publicBaseUrl.replace(/\/+$/, '')}/order-proofs/${orderId}/`);
    }
    const existingPhotos = Array.isArray(existingOrder.inspectionPhotos) ? existingOrder.inspectionPhotos : [];
    return {
      allowedUrlPrefixes,
      allowedExactUrls: [...existingPhotos, existingOrder.inspectionVideoUrl || ''].filter(Boolean),
      cloudinary: mediaStorageConfig.cloudinary
        ? { cloudName: mediaStorageConfig.cloudinary.cloudName, folder: mediaStorageConfig.cloudinary.folder }
        : null
    };
  }

  // Payment/shipment state lives in demo_checkout_orders (manual checkout).
  // Read it regardless of the prototype flag so a paid order stays protected
  // even if the flag was later switched off. Missing table = not paid.
  async function loadOrderPaymentState(adminClient, orderId) {
    if (!adminClient || !orderId) return { paidAt: null, shipmentStartedAt: null };
    try {
      const { data, error } = await adminClient
        .from('demo_checkout_orders')
        .select('paid_at, shipment_started_at')
        .eq('order_id', orderId)
        .maybeSingle();
      if (error || !data) return { paidAt: null, shipmentStartedAt: null };
      return { paidAt: data.paid_at || null, shipmentStartedAt: data.shipment_started_at || null };
    } catch {
      return { paidAt: null, shipmentStartedAt: null };
    }
  }

  async function rotateCaptureTokenVersion(adminClient, found, orderId, sellerId) {
    const nextVersion = effectiveCaptureTokenVersion(found) + 1;
    if (found.dbOrder && adminClient) {
      const { error } = await adminClient
        .from('orders')
        .update({ capture_token_version: nextVersion, updated_at: new Date().toISOString() })
        .eq('id', orderId)
        .select('capture_token_version')
        .single();
      if (!error) {
        found.rawOrder = { ...found.rawOrder, capture_token_version: nextVersion };
        return nextVersion;
      }
      const msg = String(error.message || '').toLowerCase();
      const missingColumn = error.code === 'PGRST204' || error.code === '42703' ||
        msg.includes('capture_token_version') || msg.includes('schema cache');
      if (!missingColumn) throw error;
      // Migration 034 not applied yet: fall through to the fallback override
      // so revocation still takes effect instead of silently doing nothing.
    }
    const override = {
      ...(found.visualOverride || {}),
      captureTokenVersion: nextVersion,
      updatedAt: new Date().toISOString()
    };
    fallbackVisualOverridesMemory.set(orderId, override);
    found.visualOverride = override;
    if (fallbackGuestOrdersMemory.has(orderId)) {
      fallbackGuestOrdersMemory.set(orderId, {
        ...fallbackGuestOrdersMemory.get(orderId),
        capture_token_version: nextVersion
      });
    }
    if (adminClient) {
      await writeAdminAuditLog(
        adminClient,
        {
          adminId: String(sellerId),
          adminEmail: 'seller-capture-revoke@souqalasli.com',
          action: 'order.capture_links_revoked',
          targetType: FALLBACK_ORDER_VISUAL_TARGET,
          targetId: orderId,
          details: override
        },
        { logger }
      );
    }
    return nextVersion;
  }

  async function persistOrderVisualProofUpdate(adminClient, orderId, existingCtx, patch, auditActor = {}) {
    const nowIso = patch.updated_at || new Date().toISOString();
    const { package_size: requestedPackageSize, ...dbSafePatch } = patch;
    let persistedInOrdersTable = false;
    let updatedRow = { ...existingCtx.rawOrder };

    if (existingCtx.dbOrder && adminClient) {
      const { data: updatedDb, error: updateErr } = await adminClient
        .from('orders')
        .update(dbSafePatch)
        .eq('id', orderId)
        .select('*')
        .single();

      if (!updateErr && updatedDb) {
        updatedRow = updatedDb;
        persistedInOrdersTable = true;
      } else if (updateErr && !isMissingOrderShippingSchemaError(updateErr)) {
        throw updateErr;
      }

      if (persistedInOrdersTable && requestedPackageSize) {
        try {
          const { data: pkgDb, error: pkgErr } = await adminClient
            .from('orders')
            .update({ package_size: requestedPackageSize })
            .eq('id', orderId)
            .select('*')
            .single();
          if (!pkgErr && pkgDb) {
            updatedRow = pkgDb;
          }
        } catch {
          // Migration 032 may not be applied yet; store packageSize in fallback visual override below
        }
      }
    }

    const prevVisual = existingCtx.visualOverride || {};
    const visualDetails = {
      ...prevVisual,
      ...(dbSafePatch.visual_status !== undefined ? { visualStatus: dbSafePatch.visual_status } : {}),
      ...(dbSafePatch.inspection_photos !== undefined ? { inspectionPhotos: dbSafePatch.inspection_photos } : {}),
      ...(dbSafePatch.inspection_video_url !== undefined ? { inspectionVideoUrl: dbSafePatch.inspection_video_url } : {}),
      ...(dbSafePatch.worker_name !== undefined ? { workerName: dbSafePatch.worker_name } : {}),
      ...(dbSafePatch.visual_updated_at !== undefined ? { visualUpdatedAt: dbSafePatch.visual_updated_at } : {}),
      ...(dbSafePatch.buyer_decision_at !== undefined ? { buyerDecisionAt: dbSafePatch.buyer_decision_at } : {}),
      ...(requestedPackageSize ? { packageSize: requestedPackageSize } : {}),
      updatedAt: nowIso
    };

    const needsFallbackAudit = !persistedInOrdersTable || (requestedPackageSize && !updatedRow.package_size);
    if (needsFallbackAudit) {
      fallbackVisualOverridesMemory.set(orderId, visualDetails);
      if (fallbackGuestOrdersMemory.has(orderId)) {
        fallbackGuestOrdersMemory.set(orderId, {
          ...fallbackGuestOrdersMemory.get(orderId),
          ...dbSafePatch,
          ...(requestedPackageSize ? { package_size: requestedPackageSize } : {}),
          updated_at: nowIso
        });
      }
      if (dbSafePatch.shipping_status !== undefined) {
        const prevShip = existingCtx.shippingOverride || {};
        fallbackShippingOverridesMemory.set(orderId, {
          ...prevShip,
          shippingStatus: dbSafePatch.shipping_status,
          updatedAt: nowIso
        });
      }
      if (adminClient) {
        await writeAdminAuditLog(
          adminClient,
          {
            adminId: String(auditActor.id || existingCtx.rawOrder.seller_id),
            adminEmail: String(auditActor.email || 'visual-proof@souqalasli.com'),
            action: String(auditActor.action || 'order.visual_proof_update'),
            targetType: FALLBACK_ORDER_VISUAL_TARGET,
            targetId: orderId,
            details: visualDetails
          },
          { logger }
        );
      }
    }

    return normalizeOrderForApi(updatedRow, {
      shippingOverride: persistedInOrdersTable
        ? null
        : (dbSafePatch.shipping_status !== undefined
            ? { ...(existingCtx.shippingOverride || {}), shippingStatus: dbSafePatch.shipping_status, updatedAt: nowIso }
            : existingCtx.shippingOverride),
      visualOverride: (!persistedInOrdersTable || (requestedPackageSize && !updatedRow.package_size)) ? visualDetails : null,
      claimedBuyerId: existingCtx.claimedBuyerId,
      listingPosition: existingCtx.listingPosition,
      directCheckout: existingCtx.directCheckout
    });
  }

  function buildOrderProofSafePayload(order) {
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      listingId: order.listingId,
      partName: order.partName,
      listingMake: order.listingMake,
      listingModel: order.listingModel,
      listingYear: order.listingYear,
      listingEngineCC: order.listingEngineCC,
      listingPosition: order.listingPosition,
      listingPrice: order.listingPrice,
      quantity: order.quantity,
      sellerName: order.sellerName,
      governorate: order.governorate,
      status: order.status,
      shippingStatus: order.shippingStatus,
      visualStatus: order.visualStatus,
      inspectionPhotos: order.inspectionPhotos,
      inspectionVideoUrl: order.inspectionVideoUrl,
      workerName: order.workerName,
      stockReserved: Boolean(order.stockReserved),
      directCheckout: Boolean(order.directCheckout),
      visualUpdatedAt: order.visualUpdatedAt,
      buyerDecisionAt: order.buyerDecisionAt,
      createdAt: order.createdAt
    };
  }

  const demoCheckoutEnabled = String(env.PROTOTYPE_CHECKOUT_ENABLED || '').toLowerCase() === 'true';
  const demoPackageSizes = new Set(['small', 'medium', 'large']);
  const demoPaymentMethods = new Set(['instapay', 'vodafone_cash', 'etisalat_cash', 'orange_cash', 'we_pay', 'meeza', 'visa', 'mastercard', 'apple_pay', 'fawry', 'valu', 'sympl', 'bank_installments']);

  function demoRpcError(res, error, message) {
    logger?.warn?.(`Prototype checkout operation failed: ${error?.message || error}`);
    const checkoutErrors = {
      CHECKOUT_PACKAGE_REQUIRED: 'على التاجر اختيار حجم الطرد وحفظ صور المعاينة أولاً.',
      CHECKOUT_PROOF_REQUIRED: 'على التاجر حفظ صورتين على الأقل أو فيديو للقطعة أولاً.'
    };
    if (error?.code === 'P0001' && checkoutErrors[error?.details]) message = checkoutErrors[error.details];
    if (error?.code === 'PGRST202' || error?.code === '42883' || error?.code === '42P01') {
      message = 'يرجى حفظ حجم الطرد والصور بشكل صحيح لتأكيد الطلب.';
    }
    return res.status(error?.code === 'P0001' ? 409 : 503).json({ error: message });
  }

  instance.get('/api/demo-checkout/config', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ enabled: demoCheckoutEnabled });
  });

  async function demoCheckoutState(adminClient, order) {
    if (!demoCheckoutEnabled) return null;
    try {
      const { data: demo, error } = await adminClient.from('demo_checkout_orders').select('*').eq('order_id', order.id).maybeSingle();
      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST202' || error.code === '42883') {
          return demoCheckoutFallbackState(order);
        }
        throw error;
      }
      if (!demo || !demo.package_size) {
        return { ...demoCheckoutFallbackState(order), packageSize: demo?.package_size || null };
      }
      const destination = resolveGovernorate(order.governorate);
      let shipping = demo.shipping_piasters ?? null;
      if (demo.paid_at == null && destination) {
        const { data: rate, error: rateError } = await adminClient.from('demo_shipping_rates')
          .select('amount_piasters').eq('governorate', destination.id).eq('package_size', demo.package_size).maybeSingle();
        if (!rateError && rate) {
          shipping = rate.amount_piasters;
        }
      }
      const quantity = Math.max(1, Number(order.quantity || 1));
      const unitPricePiasters = Math.round(Number(order.listingPrice || 0) * 100);
      const product = demo.paid_at ? Number(demo.product_piasters) : Math.round(Number(order.listingPrice) * quantity * 100);
      const quote = demoCheckoutQuoteState({
        order, quantity, unitPricePiasters, product, shipping, packageSize: demo.package_size, destination
      });
      return {
        ...quote,
        enabled: true,
        packageSize: demo.package_size,
        paymentMethod: demo.payment_method, paidAt: demo.paid_at,
        shipmentStartedAt: demo.shipment_started_at,
        trackingNumber: demo.shipment_started_at ? (demo.tracking_number || null) : null,
        trackingStatus: demo.shipment_started_at ? 'in_transit' : null
      };
    } catch (err) {
      logger?.warn?.(`demoCheckoutState fallback used due to: ${err?.message || err}`);
      return demoCheckoutFallbackState(order);
    }
  }

  function demoCheckoutQuoteState({ order, quantity, unitPricePiasters, product, shipping, packageSize, destination }) {
    const governorateLabel = destination?.ar || String(order.governorate || '').trim() || null;
    return {
      quantity,
      unitPricePiasters: Number.isSafeInteger(unitPricePiasters) && unitPricePiasters > 0 ? unitPricePiasters : null,
      governorate: destination?.id || null,
      governorateLabel,
      packageSize: packageSize || null,
      productPiasters: Number.isSafeInteger(product) && product > 0 ? product : null,
      shippingPiasters: Number.isSafeInteger(shipping) && shipping >= 0 ? shipping : null,
      shippingRateMissing: Boolean(packageSize && destination && !Number.isSafeInteger(shipping))
    };
  }

  function demoCheckoutFallbackState(order) {
    const quantity = Math.max(1, Number(order.quantity || 1));
    const unitPricePiasters = Math.round(Number(order.listingPrice || 0) * 100);
    const destination = resolveGovernorate(order.governorate);
    return {
      enabled: true,
      packageSize: null,
      ...demoCheckoutQuoteState({
        order, quantity, unitPricePiasters,
        product: Math.round(Number(order.listingPrice || 0) * quantity * 100),
        shipping: null, packageSize: null, destination
      })
    };
  }

  async function loadManualCheckoutSummaries(adminClient, orderIds) {
    if (!demoCheckoutEnabled || !orderIds.length) return new Map();
    try {
      const queries = [];
      for (let offset = 0; offset < orderIds.length; offset += 100) {
        queries.push(adminClient.from('demo_checkout_orders')
          .select('order_id, paid_at, shipment_started_at').in('order_id', orderIds.slice(offset, offset + 100)));
      }
      const results = await Promise.all(queries);
      for (const { error } of results) {
        if (error) {
          if (error.code === '42P01' || error.code === 'PGRST202' || error.code === '42883') return new Map();
          throw error;
        }
      }
      return new Map(results.flatMap(({ data }) => data || []).map(row => [row.order_id, {
        enabled: true, paidAt: row.paid_at, shipmentStartedAt: row.shipment_started_at
      }]));
    } catch {
      return new Map();
    }
  }

  instance.get('/api/admin/demo-shipping-rates', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res);
    if (!ctx) return;
    if (!demoCheckoutEnabled) return res.status(404).json({ error: 'الوضع التجريبي غير مفعّل.' });
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;
    const { data, error } = await adminClient.from('demo_shipping_rates').select('*').order('governorate');
    if (error) throw error;
    res.json({ rates: data });
  }));
  instance.put('/api/admin/demo-shipping-rates', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res);
    if (!ctx) return;
    if (!demoCheckoutEnabled) return res.status(404).json({ error: 'الوضع التجريبي غير مفعّل.' });
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;
    const destination = resolveGovernorate(req.body?.governorate);
    const size = req.body?.packageSize;
    const amount = req.body?.amountPiasters;
    if (!destination || !demoPackageSizes.has(size) || !Number.isInteger(amount) || amount < 0 || amount > 100000000) {
      return res.status(400).json({ error: 'بيانات سعر الشحن غير صالحة.' });
    }
    const { error } = await adminClient.from('demo_shipping_rates').upsert({
      governorate: destination.id, package_size: size, amount_piasters: amount
    }, { onConflict: 'governorate,package_size' });
    if (error) throw error;
    res.json({ success: true });
  }));

  instance.post('/api/demo-checkout/pay', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!demoCheckoutEnabled) return res.status(404).json({ error: 'الوضع التجريبي غير مفعّل.' });
    if (!isAllowedRequestOrigin(req, env)) return res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
    const authRes = await resolveBuyerProofAuth(req, { tokenParam: req.body?.token, orderIdParam: req.body?.orderId });
    if (!authRes.ok) return res.status(authRes.status).json({ error: authRes.error });
    if (!demoPaymentMethods.has(req.body?.method) || !Number.isSafeInteger(req.body?.productPiasters) || !Number.isSafeInteger(req.body?.shippingPiasters)) {
      return res.status(400).json({ error: 'بيانات الدفع غير صالحة.' });
    }
    const adminClient = getAdminClient(env);
    if (!adminClient) return res.status(503).json({ error: 'قاعدة البيانات غير متاحة.' });
    const found = await findOrderWithVisualContext(adminClient, authRes.orderId);
    if (!found?.dbOrder) return res.status(404).json({ error: 'الطلب غير متاح للدفع.' });
    if (authRes.mode === 'buyer_auth' && String(found.claimedBuyerId || found.rawOrder.buyer_id || '') !== String(authRes.buyerUid)) {
      return res.status(403).json({ error: 'غير مصرح لك بهذا الطلب.' });
    }
    const order = normalizeOrderForApi(found.rawOrder);
    const destination = resolveGovernorate(order.governorate);
    if (!destination) return res.status(400).json({ error: 'محافظة الشحن غير صالحة.' });
    const { error } = await adminClient.rpc('demo_pay_order', {
      p_order_id: order.id, p_method: req.body.method, p_governorate: destination.id,
      p_expected_product: req.body.productPiasters, p_expected_shipping: req.body.shippingPiasters
    });
    if (error) return demoRpcError(res, error, 'تعذر تسجيل الدفع. تحقق من حالة الطلب والأسعار ثم حدّث الصفحة.');
    res.json({ demo: await demoCheckoutState(adminClient, order) });
  }));

  instance.post('/api/seller/orders/:orderId/demo-pay', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    if (!demoCheckoutEnabled) return res.status(404).json({ error: 'الوضع التجريبي غير مفعّل.' });
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;
    const id = String(req.params.orderId || '');
    if (!isValidUuid(id)) return res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
    const found = await findOrderWithVisualContext(adminClient, id);
    if (!found?.dbOrder || found.rawOrder.seller_id !== ctx.claims.uid) {
      return res.status(404).json({ error: 'الطلب غير متاح أو ليس تخصك.' });
    }
    const order = normalizeOrderForApi(found.rawOrder);
    const destination = resolveGovernorate(order.governorate);
    const { data: demo } = await adminClient.from('demo_checkout_orders').select('*').eq('order_id', id).maybeSingle();
    if (!demo || !demo.package_size) {
      return res.status(400).json({ error: 'يرجى اختيار حجم الطرد وحفظ المعاينة أولاً.' });
    }
    const { data: rate } = await adminClient.from('demo_shipping_rates')
      .select('amount_piasters').eq('governorate', destination?.id || 'cairo').eq('package_size', demo.package_size).maybeSingle();
    const shipping = rate?.amount_piasters || 5000;
    const product = Math.round(Number(order.listingPrice || 0) * Number(order.quantity || 1) * 100);

    const { error } = await adminClient.from('demo_checkout_orders').update({
      payment_method: 'visa',
      product_piasters: product > 0 ? product : 10000,
      shipping_piasters: shipping,
      paid_at: new Date().toISOString()
    }).eq('order_id', id);

    if (error) return res.status(500).json({ error: error.message });
    const refreshed = await findOrderWithVisualContext(adminClient, id);
    const refreshedOrder = normalizeOrderForApi(refreshed.rawOrder);
    res.json({ success: true, demo: await demoCheckoutState(adminClient, refreshedOrder) });
  }));

  instance.post('/api/seller/orders/:orderId/demo-shipment', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    if (!demoCheckoutEnabled) return res.status(404).json({ error: 'الوضع التجريبي غير مفعّل.' });
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;
    const id = String(req.params.orderId || '');
    if (!isValidUuid(id)) return res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
    if (req.body?.trackingNumber != null && typeof req.body.trackingNumber !== 'string') {
      return res.status(400).json({ error: 'رقم الشحنة غير صالح.' });
    }
    const trackingNumber = (req.body?.trackingNumber || '').trim().toUpperCase() || null;
    if (trackingNumber && !/^[A-Z0-9][A-Z0-9-]{0,64}$/.test(trackingNumber)) {
      return res.status(400).json({ error: 'رقم الشحنة يجب أن يحتوي على حروف إنجليزية وأرقام وشرطات، بحد أقصى 65 حرفاً.' });
    }
    const { error } = await adminClient.rpc('demo_link_shipment', { p_order_id: id, p_seller_id: ctx.claims.uid, p_tracking_number: trackingNumber });
    if (error) return demoRpcError(res, error, 'تأكيد الشحن متاح للتاجر بعد الدفع فقط.');
    const found = await findOrderWithVisualContext(adminClient, id);
    res.json({ demo: await demoCheckoutState(adminClient, normalizeOrderForApi(found.rawOrder)) });
  }));

  // POST /api/seller/orders — Seller creates a manual order or saves a scanned handwritten sales order
  instance.post('/api/seller/orders', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const sellerId = ctx.claims.uid;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const source = String(body.source || 'manual').trim().toLowerCase() === 'handwritten_sheet'
      ? 'handwritten_sheet'
      : 'manual';

    const rawListingId = String(body.listingId || '').trim();
    if (rawListingId && !isValidUuid(rawListingId)) {
      res.status(400).json({ error: 'معرّف القطعة غير صالح.' });
      return;
    }

    const rawPartName = String(body.partName || '').trim().slice(0, 200);
    const rawPartNumber = ''; // OEM/part-number field removed from the website
    const rawMake = String(body.listingMake || body.make || '').trim().slice(0, 100);
    const rawModel = String(body.listingModel || body.model || '').trim().slice(0, 100);
    const rawYear = String(body.listingYear || body.year || '').trim().slice(0, 40);
    const rawEngineCC = normalizeEngineCC(body.listingEngineCC || body.engineCC || body.engine_cc || '') || null;
    const rawQuantity = Number(body.quantity ?? 1);
    const quantity = Number.isFinite(rawQuantity) ? Math.round(rawQuantity) : 0;
    if (quantity < 1 || quantity > 1000) {
      res.status(400).json({ error: 'الكمية يجب أن تكون رقمًا صحيحًا بين 1 و 1000.' });
      return;
    }

    const rawPrice = body.listingPrice ?? body.price ?? 0;
    const listingPrice = rawPrice === '' || rawPrice === null || rawPrice === undefined ? 0 : Number(rawPrice);
    if (!Number.isFinite(listingPrice) || listingPrice < 0 || listingPrice > 100000000) {
      res.status(400).json({ error: 'السعر غير صالح.' });
      return;
    }

    const buyerName = String(body.buyerName || '').trim().slice(0, 120)
      || (source === 'handwritten_sheet' ? 'عميل فاتورة ورقية' : '');
    if (!buyerName || buyerName.length < 2) {
      res.status(400).json({ error: 'يرجى كتابة اسم المشتري.' });
      return;
    }

    const rawBuyerContact = String(body.buyerContact || body.buyerPhone || '').trim().slice(0, 30);
    const buyerPhoneNormalized = normalizeEgyptianPhone(rawBuyerContact);
    const buyerDigits = buyerPhoneNormalized.replace(/\D/g, '');
    if (source !== 'handwritten_sheet' && (buyerDigits.length < 7 || buyerDigits.length > 20)) {
      res.status(400).json({ error: 'يرجى إدخال رقم هاتف صحيح للمشتري.' });
      return;
    }
    if (rawBuyerContact && (buyerDigits.length < 7 || buyerDigits.length > 20)) {
      res.status(400).json({ error: 'رقم هاتف المشتري غير صالح.' });
      return;
    }

    const governorateRaw = String(body.governorate || '').trim().slice(0, 80);
    const governorateObj = governorateRaw ? resolveGovernorate(governorateRaw) : null;
    const governorate = governorateObj ? governorateObj.ar : governorateRaw;
    const addressNotes = String(body.addressNotes || '').trim().slice(0, 500);
    const monitoringNotes = String(body.monitoringNotes || body.notes || '').trim().slice(0, 1000);
    const requestedStatusRaw = String(body.status || 'pending').trim().toLowerCase();
    const allowedManualStatuses = new Set(['pending', 'accepted', 'delivered']);
    if (!allowedManualStatuses.has(requestedStatusRaw)) {
      res.status(400).json({ error: 'حالة الطلب المبدئية غير صالحة.' });
      return;
    }

    const customOrderNumber = String(body.orderNumber || '').trim().replace(/\s+/g, '-').slice(0, 40);

    try {
      let ownedListing = null;
      if (rawListingId) {
        const { data: listingRow, error: listingErr } = await adminClient
          .from('listings')
          .select('*')
          .eq('id', rawListingId)
          .maybeSingle();
        if (listingErr) throw listingErr;
        if (!listingRow) {
          res.status(404).json({ error: 'القطعة المختارة غير موجودة.' });
          return;
        }
        if (String(listingRow.seller_id || '') !== String(sellerId)) {
          res.status(403).json({ error: 'غير مصرح لك بإنشاء طلب على قطعة لا تخص متجرك.' });
          return;
        }
        ownedListing = listingRow;
      }

      const partName = rawPartName || String(ownedListing?.part_name || '').trim();
      if (!partName) {
        res.status(400).json({ error: 'يرجى كتابة اسم القطعة المطلوبة.' });
        return;
      }

      const { data: sellerProfile } = await adminClient
        .from('seller_profiles')
        .select('id, store_name, phone, is_suspended')
        .eq('id', sellerId)
        .maybeSingle();

      if (sellerProfile?.is_suspended) {
        res.status(403).json({ error: 'حساب هذا التاجر موقوف مؤقتًا عن إنشاء الطلبات.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const orderNumber = customOrderNumber || generateOrderNumber(sellerId);
      const sellerName = String(sellerProfile?.store_name || ownedListing?.seller_name || 'متجر التاجر').trim().slice(0, 200);
      const sellerPhone = await resolveSellerPhoneFromAuth(
        adminClient,
        sellerId,
        String(sellerProfile?.phone || ownedListing?.seller_contact || '').trim()
      );

      const finalMake = rawMake || String(ownedListing?.make || '').trim();
      const finalModel = rawModel || String(ownedListing?.model || '').trim();
      const finalYear = rawYear || String(ownedListing?.year || '').trim();
      const finalPartNumber = '';
      const finalPrice = listingPrice > 0 ? listingPrice : (Number(ownedListing?.price || 0) || 0);
      const finalEngineCC = rawEngineCC || normalizeEngineCC(ownedListing?.engine_cc ?? '') || null;

      const shippingStatus = requestedStatusRaw === 'delivered'
        ? 'delivered'
        : requestedStatusRaw === 'accepted'
          ? 'ready_for_pickup'
          : 'pending_confirmation';

      let insertedOrder = null;
      const canInsertIntoOrdersTable = Boolean(ownedListing && rawBuyerContact && buyerDigits.length >= 7);
      if (canInsertIntoOrdersTable) {
        const dbRow = {
          order_number: orderNumber,
          listing_id: ownedListing.id,
          seller_id: sellerId,
          buyer_id: null,
          part_name: partName.slice(0, 200),
          part_number: finalPartNumber.slice(0, 100),
          listing_make: finalMake.slice(0, 100),
          listing_model: finalModel.slice(0, 100),
          listing_year: finalYear.slice(0, 40),
          listing_engine_cc: finalEngineCC,
          listing_price: finalPrice,
          seller_name: sellerName,
          quantity,
          buyer_name: buyerName,
          buyer_contact: rawBuyerContact,
          buyer_phone_normalized: buyerPhoneNormalized,
          governorate,
          address_notes: addressNotes,
          status: requestedStatusRaw,
          shipping_status: shippingStatus,
          tracking_code: '',
          monitoring_notes: monitoringNotes,
          visual_status: 'awaiting_capture',
          inspection_photos: [],
          inspection_video_url: '',
          worker_name: '',
          stock_reserved: false,
          ...(requestedStatusRaw === 'delivered' ? { delivered_at: nowIso } : {})
        };

        const { data: createdRow, error: insertErr } = await adminClient
          .from('orders')
          .insert(dbRow)
          .select('*')
          .single();

        if (!insertErr && createdRow) {
          insertedOrder = createdRow;
        } else if (insertErr && !isMissingOrderShippingSchemaError(insertErr)) {
          throw insertErr;
        }
      }

      if (insertedOrder) {
        await writeAdminAuditLog(
          adminClient,
          {
            adminId: String(sellerId),
            adminEmail: String(ctx.access?.email || ''),
            action: 'order.seller_created',
            targetType: 'order',
            targetId: insertedOrder.id,
            details: {
              source,
              orderNumber: insertedOrder.order_number,
              listingId: insertedOrder.listing_id
            }
          },
          { logger }
        );

        const normalized = normalizeOrderForApi(insertedOrder, {
          sellerPhone,
          listingPosition: String(ownedListing?.position || '').trim()
        });
        res.status(201).json({ order: normalized, storedInOrdersTable: true });
        return;
      }

      const fallbackId = crypto.randomUUID();
      const fallbackRecord = {
        id: fallbackId,
        order_number: orderNumber,
        listing_id: ownedListing ? ownedListing.id : '',
        seller_id: sellerId,
        buyer_id: null,
        part_name: partName.slice(0, 200),
        part_number: finalPartNumber.slice(0, 100),
        listing_make: finalMake.slice(0, 100),
        listing_model: finalModel.slice(0, 100),
        listing_year: finalYear.slice(0, 40),
        listing_engine_cc: finalEngineCC,
        listing_position: String(ownedListing?.position || '').trim(),
        listing_price: finalPrice,
        seller_name: sellerName,
        seller_phone: sellerPhone,
        quantity,
        buyer_name: buyerName,
        buyer_contact: rawBuyerContact || '',
        buyer_phone_normalized: buyerPhoneNormalized || '',
        governorate,
        address_notes: addressNotes,
        status: requestedStatusRaw,
        shipping_status: shippingStatus,
        tracking_code: '',
        monitoring_notes: monitoringNotes,
        visual_status: 'awaiting_capture',
        inspection_photos: [],
        inspection_video_url: '',
        worker_name: '',
        stock_reserved: false,
        manual_order_source: source,
        ...(requestedStatusRaw === 'delivered' ? { delivered_at: nowIso } : {}),
        created_at: nowIso,
        updated_at: nowIso
      };

      fallbackGuestOrdersMemory.set(fallbackId, fallbackRecord);
      await writeAdminAuditLog(
        adminClient,
        {
          adminId: String(sellerId),
          adminEmail: String(ctx.access?.email || ''),
          action: source === 'handwritten_sheet' ? 'order.handwritten_imported' : 'order.manual_created',
          targetType: FALLBACK_GUEST_ORDER_TARGET,
          targetId: fallbackId,
          details: fallbackRecord
        },
        { logger }
      );

      const normalizedFallback = normalizeOrderForApi(fallbackRecord, {
        sellerPhone,
        listingPosition: String(ownedListing?.position || '').trim()
      });
      res.status(201).json({ order: normalizedFallback, storedInOrdersTable: false });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_create_order_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        sellerId,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر حفظ الطلب الجديد الآن. حاول مرة أخرى.' });
    }
  }));

  // PATCH /api/seller/orders/:orderId/status — Fallback status transition for manual/fallback seller orders
  instance.patch('/api/seller/orders/:orderId/status', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const orderId = String(req.params.orderId || '').trim();
    if (!isValidUuid(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    const nextStatus = String(req.body?.status || '').trim().toLowerCase();
    if (!['pending', 'accepted', 'declined', 'cancelled', 'delivered'].includes(nextStatus)) {
      res.status(400).json({ error: 'حالة الطلب المطلوبة غير صالحة.' });
      return;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (String(found.rawOrder.seller_id || '') !== String(ctx.claims.uid)) {
        res.status(403).json({ error: 'غير مصرح لك بتحديث حالة هذا الطلب.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const nextShippingStatus = nextStatus === 'delivered'
        ? 'delivered'
        : (nextStatus === 'cancelled' || nextStatus === 'declined')
          ? 'cancelled'
          : nextStatus === 'accepted'
            ? (found.rawOrder.shipping_status && found.rawOrder.shipping_status !== 'pending_confirmation'
                ? found.rawOrder.shipping_status
                : 'ready_for_pickup')
            : 'pending_confirmation';

      if (found.dbOrder) {
        const dbPatch = {
          status: nextStatus,
          shipping_status: nextShippingStatus,
          updated_at: nowIso,
          ...(nextStatus === 'delivered' ? { delivered_at: nowIso } : {})
        };
        const { data: updatedDb, error: updateErr } = await adminClient
          .from('orders')
          .update(dbPatch)
          .eq('id', orderId)
          .select('*')
          .single();
        if (updateErr) throw updateErr;
        res.status(200).json({
          order: normalizeOrderForApi(updatedDb, {
            visualOverride: found.visualOverride,
            claimedBuyerId: found.claimedBuyerId,
            listingPosition: found.listingPosition
          }),
          stockTracked: false
        });
        return;
      }

      const updatedFallback = {
        ...found.rawOrder,
        id: orderId,
        status: nextStatus,
        shipping_status: nextShippingStatus,
        updated_at: nowIso,
        ...(nextStatus === 'delivered' ? { delivered_at: nowIso } : {})
      };
      fallbackGuestOrdersMemory.set(orderId, updatedFallback);
      await writeAdminAuditLog(
        adminClient,
        {
          adminId: String(ctx.claims.uid),
          adminEmail: String(ctx.access?.email || ''),
          action: 'order.seller_status_updated',
          targetType: FALLBACK_GUEST_ORDER_TARGET,
          targetId: orderId,
          details: updatedFallback
        },
        { logger }
      );

      res.status(200).json({
        order: normalizeOrderForApi(updatedFallback, {
          shippingOverride: found.shippingOverride,
          visualOverride: found.visualOverride,
          claimedBuyerId: found.claimedBuyerId,
          listingPosition: found.listingPosition
        }),
        stockTracked: false
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_order_status_update_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        orderId,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تحديث حالة الطلب الآن. حاول مرة أخرى.' });
    }
  }));

  // PATCH /api/seller/orders/:orderId/shipping — Seller marks an accepted order as shipped
  instance.patch('/api/seller/orders/:orderId/shipping', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const orderId = String(req.params.orderId || '').trim();
    if (!isValidUuid(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    const requestedStatus = String(req.body?.shippingStatus || '').trim().toLowerCase();
    if (requestedStatus !== 'in_transit') {
      res.status(400).json({ error: 'حالة الشحن المطلوبة غير مدعومة.' });
      return;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (String(found.rawOrder.seller_id || '') !== String(ctx.claims.uid)) {
        res.status(403).json({ error: 'غير مصرح لك بتحديث شحن هذا الطلب.' });
        return;
      }
      const orderStatus = String(found.rawOrder.status || '').trim().toLowerCase();
      if (orderStatus !== 'accepted') {
        res.status(409).json({ error: 'لا يمكن تأكيد الشحن إلا لطلب مقبول.' });
        return;
      }

      const nowIso = new Date().toISOString();
      let updatedRow = found.rawOrder;
      let persistedInTable = false;

      if (found.dbOrder) {
        const { data: updatedDb, error: updateErr } = await adminClient
          .from('orders')
          .update({ shipping_status: 'in_transit', updated_at: nowIso })
          .eq('id', orderId)
          .select('*')
          .single();

        if (!updateErr && updatedDb) {
          updatedRow = updatedDb;
          persistedInTable = true;
        } else if (updateErr && !isMissingOrderShippingSchemaError(updateErr)) {
          throw updateErr;
        }
      }

      if (!persistedInTable) {
        const prevOverride = found.shippingOverride || {};
        const override = {
          ...prevOverride,
          shippingStatus: 'in_transit',
          updatedAt: nowIso
        };
        fallbackShippingOverridesMemory.set(orderId, override);
        if (fallbackGuestOrdersMemory.has(orderId)) {
          fallbackGuestOrdersMemory.set(orderId, {
            ...fallbackGuestOrdersMemory.get(orderId),
            shipping_status: 'in_transit',
            updated_at: nowIso
          });
        }
        await writeAdminAuditLog(
          adminClient,
          {
            adminId: String(ctx.claims.uid),
            adminEmail: String(ctx.access.email || ''),
            action: 'order.seller_shipped',
            targetType: FALLBACK_ORDER_SHIPPING_TARGET,
            targetId: orderId,
            details: override
          },
          { logger }
        );
      } else {
        await writeAdminAuditLog(
          adminClient,
          {
            adminId: String(ctx.claims.uid),
            adminEmail: String(ctx.access.email || ''),
            action: 'order.seller_shipped',
            targetType: 'order',
            targetId: orderId,
            details: {
              orderNumber: updatedRow.order_number || null,
              shippingStatus: 'in_transit'
            }
          },
          { logger }
        );
      }

      const normalized = normalizeOrderForApi(updatedRow, {
        shippingOverride: persistedInTable ? null : {
          shippingStatus: 'in_transit',
          updatedAt: nowIso
        },
        visualOverride: found.visualOverride,
        claimedBuyerId: found.claimedBuyerId,
        listingPosition: found.listingPosition
      });

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({ order: normalized });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_order_shipping_update_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        orderId,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تحديث حالة الشحن الآن. حاول مرة أخرى.' });
    }
  }));

  // POST /api/seller/orders/:orderId/capture-link — Authenticated seller generates worker capture & buyer proof links
  instance.post('/api/seller/orders/:orderId/capture-link', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const orderId = String(req.params.orderId || '').trim();
    if (!isValidUuid(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (String(found.rawOrder.seller_id || '') !== String(ctx.claims.uid)) {
        res.status(403).json({ error: 'غير مصرح لك بإنشاء رابط تصوير لهذا الطلب.' });
        return;
      }

      const linksRevoked = req.body?.rotateCaptureToken === true;
      if (linksRevoked) {
        await rotateCaptureTokenVersion(adminClient, found, orderId, ctx.claims.uid);
      }
      const tokenVersion = effectiveCaptureTokenVersion(found);

      const normalizedOrder = normalizeOrderForApi(found.rawOrder, {
        shippingOverride: found.shippingOverride,
        visualOverride: found.visualOverride,
        claimedBuyerId: found.claimedBuyerId,
        listingPosition: found.listingPosition
      });

      const workerToken = signOrderCapabilityToken({
        orderId,
        sellerId: ctx.claims.uid,
        purpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE,
        tokenVersion,
        env
      });
      const buyerToken = signOrderCapabilityToken({
        orderId,
        sellerId: ctx.claims.uid,
        purpose: PROOF_TOKEN_PURPOSES.BUYER_PROOF,
        tokenVersion,
        env
      });

      const origin = resolveSiteOrigin(req, env);
      const workerCaptureUrl = `${origin}/order_capture?token=${encodeURIComponent(workerToken)}`;
      const buyerProofUrl = `${origin}/order_proof?token=${encodeURIComponent(buyerToken)}`;
      const lang = String(req.body?.lang || 'ar').toLowerCase() === 'en' ? 'en' : 'ar';
      const { sellerQuoteUrl, sellerWhatsAppUrl } = buildSellerQuoteLinkBundle(req, normalizedOrder, {
        sellerPhone: normalizedOrder.sellerPhone,
        lang
      });

      res.status(200).json({
        orderId,
        orderNumber: normalizedOrder.orderNumber,
        visualStatus: normalizedOrder.visualStatus,
        captureTokenVersion: tokenVersion,
        linksRevoked,
        demo: demoCheckoutEnabled ? await demoCheckoutState(adminClient, normalizedOrder) : null,
        workerToken,
        workerCaptureUrl,
        sellerQuoteUrl,
        sellerWhatsAppUrl,
        buyerProofUrl,
        workerWhatsAppUrl: buildWorkerWhatsAppShareUrl({
          order: normalizedOrder,
          captureUrl: workerCaptureUrl,
          lang
        }),
        buyerWhatsAppUrl: buildBuyerProofWhatsAppShareUrl({
          order: normalizedOrder,
          proofUrl: buyerProofUrl,
          buyerPhone: normalizedOrder.buyerContact,
          lang
        }),
        mediaConfig: {
          provider: mediaStorageConfig.provider,
          presignEndpoint: '/api/order-capture/presign',
          maxPhotos: MAX_INSPECTION_PHOTOS,
          maxImageBytes: MAX_IMAGE_FILE_BYTES,
          maxVideoBytes: MAX_INSPECTION_VIDEO_BYTES,
          allowedImageMimeTypes: [...ALLOWED_IMAGE_MIME_TYPES],
          allowedVideoMimeTypes: [...ALLOWED_VIDEO_MIME_TYPES],
          ...(mediaStorageConfig.provider === 'cloudinary' && mediaStorageConfig.cloudinary
            ? { cloudinary: mediaStorageConfig.cloudinary }
            : {})
        }
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_capture_link_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        orderId,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر إنشاء رابط التصوير للطلب حاليًا.' });
    }
  }));

  
  // POST /api/seller/orders/:orderId/cancel-visual-request — Seller cancels a photo request
  instance.post('/api/seller/orders/:orderId/cancel-visual-request', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const orderId = String(req.params.orderId || '').trim();
    if (!isValidUuid(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (String(found.rawOrder.seller_id || '') !== String(ctx.claims.uid)) {
        res.status(403).json({ error: 'غير مصرح لك بإلغاء طلب التصوير لهذا الطلب.' });
        return;
      }

      const orderStatus = String(found.rawOrder.status || '').toLowerCase();
      if (['cancelled', 'declined', 'delivered', 'completed'].includes(orderStatus)) {
        res.status(400).json({ error: 'لا يمكن إلغاء طلب التصوير لطلب في هذه الحالة.' });
        return;
      }

      const visualStatus = normalizeVisualStatus(
        found.visualOverride?.visualStatus ?? found.visualOverride?.visual_status ?? found.rawOrder.visual_status
      );
      if (!['awaiting_capture', 'reshoot_requested'].includes(visualStatus)) {
        res.status(400).json({ error: 'لا يمكن إلغاء طلب التصوير في هذه الحالة.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const updatedOrder = await persistOrderVisualProofUpdate(
        adminClient,
        orderId,
        found,
        {
          visual_status: 'cancelled_by_seller',
          visual_updated_at: nowIso,
          updated_at: nowIso
        },
        {
          id: found.rawOrder.seller_id,
          email: 'seller-cancel-visual@souqalasli.com',
          action: 'order.seller_cancel_visual_request'
        }
      );

      const safeOrder = buildOrderProofSafePayload(updatedOrder);
      delete safeOrder.governorate;
      delete safeOrder.listingPrice;

      res.status(200).json({
        order: safeOrder,
        message: 'تم إلغاء طلب التصوير بنجاح.'
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_cancel_visual_request_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        orderId,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر إلغاء طلب التصوير حاليًا.' });
    }
  }));

// GET /api/order-capture?token=... — Passwordless worker capture or seller instant quote read
  instance.get('/api/order-capture', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const token = String(req.query.token || '').trim();
    const verified = verifyOrderCapabilityToken(token, {
      expectedPurposes: [PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, PROOF_TOKEN_PURPOSES.SELLER_QUOTE],
      env
    });
    if (!verified.valid) {
      res.status(401).json({ error: 'رابط التصوير غير صالح أو منتهي الصلاحية. اطلب رابطًا جديدًا من التاجر.' });
      return;
    }

    const isSellerQuote = verified.payload.purpose === PROOF_TOKEN_PURPOSES.SELLER_QUOTE;

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, verified.payload.orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب المرتبط بهذا الرابط غير موجود.' });
        return;
      }
      if (!captureTokenMatchesOrder(verified, found)) {
        res.status(401).json({ error: 'رابط التصوير غير صالح أو تم إلغاؤه. اطلب رابطًا جديدًا من التاجر.' });
        return;
      }

      const order = normalizeOrderForApi(found.rawOrder, {
        shippingOverride: found.shippingOverride,
        visualOverride: found.visualOverride,
        claimedBuyerId: found.claimedBuyerId,
        listingPosition: found.listingPosition,
        directCheckout: found.directCheckout
      });

      const demoState = demoCheckoutEnabled ? await demoCheckoutState(adminClient, order) : null;
      const effectivePackageSize = normalizePackageSize(demoState?.packageSize || order.packageSize || '') || null;

      const safeOrder = buildOrderProofSafePayload(order);
      if (!isSellerQuote) {
        // Remove buyer governorate & listing price from worker screen — worker only needs exact part specs to pull from shelf
        delete safeOrder.governorate;
        delete safeOrder.listingPrice;
      } else {
        safeOrder.packageSize = effectivePackageSize;
      }

      res.status(200).json({
        order: safeOrder,
        quoteMode: isSellerQuote,
        ...(isSellerQuote ? { priceMissing: !(Number(order.listingPrice || 0) > 0) } : {}),
        packageSize: effectivePackageSize,
        demo: demoCheckoutEnabled ? { enabled: true, packageSize: effectivePackageSize } : null,
        mediaConfig: {
          provider: mediaStorageConfig.provider,
          presignEndpoint: '/api/order-capture/presign',
          maxPhotos: MAX_INSPECTION_PHOTOS,
          maxImageBytes: MAX_IMAGE_FILE_BYTES,
          maxVideoBytes: MAX_INSPECTION_VIDEO_BYTES,
          allowedImageMimeTypes: [...ALLOWED_IMAGE_MIME_TYPES],
          allowedVideoMimeTypes: [...ALLOWED_VIDEO_MIME_TYPES],
          ...(mediaStorageConfig.provider === 'cloudinary' && mediaStorageConfig.cloudinary
            ? { cloudinary: mediaStorageConfig.cloudinary }
            : {})
        }
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'order_capture_load_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تحميل بيانات الطلب حاليًا.' });
    }
  }));

  // POST /api/order-capture/presign — Scoped capability-token presigned PUT URL for worker or seller quote media
  instance.post('/api/order-capture/presign', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const token = String(req.body?.token || req.headers['x-order-capture-token'] || '').trim();
    const verified = verifyOrderCapabilityToken(token, {
      expectedPurposes: [PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, PROOF_TOKEN_PURPOSES.SELLER_QUOTE],
      env
    });
    if (!verified.valid) {
      res.status(401).json({ error: 'رابط التصوير غير صالح أو منتهي الصلاحية.' });
      return;
    }

    // Bind the token to the order (seller + revocation version) and refuse to
    // mint upload URLs once media can no longer change.
    let presignAdminClient = null;
    try {
      presignAdminClient = getAdminClient(env);
    } catch {
      presignAdminClient = null;
    }
    const presignFound = await findOrderWithVisualContext(presignAdminClient, verified.payload.orderId);
    if (!presignFound) {
      res.status(404).json({ error: 'الطلب المرتبط بهذا الرابط غير موجود.' });
      return;
    }
    if (!captureTokenMatchesOrder(verified, presignFound)) {
      res.status(401).json({ error: 'رابط التصوير غير صالح أو تم إلغاؤه. اطلب رابطًا جديدًا من التاجر.' });
      return;
    }
    const presignOrder = normalizeOrderForApi(presignFound.rawOrder, {
      shippingOverride: presignFound.shippingOverride,
      visualOverride: presignFound.visualOverride
    });
    const presignPayment = await loadOrderPaymentState(presignAdminClient, verified.payload.orderId);
    const presignGuard = evaluateCaptureSubmissionGuard({
      order: presignOrder,
      isSellerQuote: verified.payload.purpose === PROOF_TOKEN_PURPOSES.SELLER_QUOTE,
      // A presign means new media is coming; probe with a sentinel change.
      photos: [...presignOrder.inspectionPhotos, 'presign-probe'],
      videoUrl: presignOrder.inspectionVideoUrl,
      paidAt: presignPayment.paidAt,
      shipmentStartedAt: presignPayment.shipmentStartedAt
    });
    if (!presignGuard.allowed) {
      res.status(presignGuard.httpStatus).json({ error: presignGuard.error });
      return;
    }

    const quota = sellerPresignQuota.check(`worker-presign:${verified.payload.orderId}`);
    if (!quota.allowed) {
      res.status(429).json({ error: 'تم تجاوز الحد المسموح لرفع الملفات لهذا الطلب. انتظر قليلاً.' });
      return;
    }

    const contentType = String(req.body?.contentType || '').trim().toLowerCase();
    const isImage = ALLOWED_IMAGE_MIME_TYPES.includes(contentType);
    const isVideo = ALLOWED_VIDEO_MIME_TYPES.includes(contentType);
    if (!isImage && !isVideo) {
      res.status(400).json({ error: 'صيغة الملف غير مدعومة. استخدم صور JPG/PNG/WebP أو فيديو MP4/WebM.' });
      return;
    }

    const sizeBytes = Number(req.body?.sizeBytes);
    const maxBytes = isVideo ? MAX_INSPECTION_VIDEO_BYTES : MAX_IMAGE_FILE_BYTES;
    if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
      res.status(400).json({ error: 'حجم الملف غير صالح.' });
      return;
    }
    if (sizeBytes > maxBytes) {
      res.status(413).json({
        error: isVideo
          ? 'حجم الفيديو يتجاوز الحد الأقصى المسموح به (25 ميجابايت).'
          : 'حجم الصورة يتجاوز الحد الأقصى المسموح به (5 ميجابايت).'
      });
      return;
    }

    const objectKey = buildSafeOrderProofObjectKey({
      orderId: verified.payload.orderId,
      contentType
    });

    if (mediaStorageConfig.provider === 's3' && mediaStorageConfig.s3) {
      const signed = createS3PresignedPutUrl({
        endpoint: mediaStorageConfig.s3.endpoint,
        region: mediaStorageConfig.s3.region,
        bucket: mediaStorageConfig.s3.bucket,
        accessKeyId: mediaStorageConfig.s3.accessKeyId,
        secretAccessKey: mediaStorageConfig.s3.secretAccessKey,
        publicBaseUrl: mediaStorageConfig.s3.publicBaseUrl,
        objectKey,
        contentType
      });
      res.status(200).json({ ...signed, storage: 's3' });
      return;
    }

    const adminClient = presignAdminClient;

    if (adminClient?.storage?.from) {
      try {
        const bucket = adminClient.storage.from('order-inspection-media');
        if (typeof bucket.createSignedUploadUrl === 'function') {
          const { data: signedUpload, error: signErr } = await bucket.createSignedUploadUrl(objectKey);
          if (!signErr && signedUpload?.signedUrl) {
            const { data: pubData } = bucket.getPublicUrl(objectKey);
            if (pubData?.publicUrl) {
              res.status(200).json({
                uploadUrl: signedUpload.signedUrl,
                publicUrl: pubData.publicUrl,
                objectKey,
                method: 'PUT',
                headers: { 'Content-Type': contentType },
                storage: 'supabase-storage'
              });
              return;
            }
          }
        }
      } catch {
        // Fall through to 503 so client uses safe compressed fallback
      }
    }

    res.status(503).json({ error: 'التخزين السحابي المباشر غير متاح حاليًا.' });
  }));

  // POST /api/order-capture/submit — Worker capture or Seller instant quote submission
  instance.post('/api/order-capture/submit', listingWriteLimiter, asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const token = String(req.body?.token || req.headers['x-order-capture-token'] || '').trim();
    const verified = verifyOrderCapabilityToken(token, {
      expectedPurposes: [PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, PROOF_TOKEN_PURPOSES.SELLER_QUOTE],
      env
    });
    if (!verified.valid) {
      res.status(401).json({ error: 'رابط التصوير غير صالح أو منتهي الصلاحية.' });
      return;
    }

    const isSellerQuote = verified.payload.purpose === PROOF_TOKEN_PURPOSES.SELLER_QUOTE;

    const rawOrderPrice = req.body?.orderPrice;
    const hasSubmittedPrice = rawOrderPrice !== undefined && rawOrderPrice !== null && String(rawOrderPrice).trim() !== '';
    const parsedOrderPrice = hasSubmittedPrice ? Number(rawOrderPrice) : null;
    if (hasSubmittedPrice && (!Number.isFinite(parsedOrderPrice) || parsedOrderPrice <= 0 || parsedOrderPrice > 100000000)) {
      res.status(400).json({ error: 'أدخل سعرًا صحيحًا للقطعة أكبر من صفر.' });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    try {
      const orderId = verified.payload.orderId;
      const found = await findOrderWithVisualContext(adminClient, orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (!captureTokenMatchesOrder(verified, found)) {
        res.status(401).json({ error: 'رابط التصوير غير صالح أو تم إلغاؤه. اطلب رابطًا جديدًا من التاجر.' });
        return;
      }

      const currentOrder = normalizeOrderForApi(found.rawOrder, {
        shippingOverride: found.shippingOverride,
        visualOverride: found.visualOverride,
        claimedBuyerId: found.claimedBuyerId,
        listingPosition: found.listingPosition,
        directCheckout: found.directCheckout
      });
      const paymentState = await loadOrderPaymentState(adminClient, orderId);
      const requestedPackageSize = normalizePackageSize(req.body?.packageSize);
      const guard = evaluateCaptureSubmissionGuard({
        order: currentOrder,
        isSellerQuote,
        hasSubmittedPrice,
        submittedPrice: parsedOrderPrice,
        photos: Array.isArray(req.body?.photos ?? req.body?.inspectionPhotos)
          ? (req.body.photos ?? req.body.inspectionPhotos)
          : [],
        videoUrl: String(req.body?.videoUrl ?? req.body?.inspectionVideoUrl ?? ''),
        requestedPackageSize,
        paidAt: paymentState.paidAt,
        shipmentStartedAt: paymentState.shipmentStartedAt
      });
      if (!guard.allowed) {
        res.status(guard.httpStatus).json({ error: guard.error });
        return;
      }

      const validation = validateInspectionSubmissionPayload(
        req.body || {},
        captureMediaPolicy(orderId, currentOrder)
      );
      if (!validation.valid) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const existingPrice = Number(found.rawOrder.listing_price ?? found.rawOrder.listingPrice ?? 0) || 0;
      const priceWasMissing = existingPrice <= 0;
      if (isSellerQuote && priceWasMissing && !hasSubmittedPrice) {
        res.status(400).json({ error: 'يرجى إدخال سعر القطعة أولاً.' });
        return;
      }

      // A seller quote for an unpriced request always needs buyer confirmation of the
      // newly entered price/photos. Priced direct-checkout orders keep their existing
      // approval, as does an identical-media resubmit (e.g. package-size-only save)
      // on an already-approved order.
      const keepsExistingApproval = currentOrder.visualStatus === 'buyer_approved' &&
        !guard.mediaChanged && !guard.priceChanged;
      const requiresBuyerApproval = (!found.directCheckout || priceWasMissing) && !keepsExistingApproval;

      if (demoCheckoutEnabled) {
        if (!found.dbOrder || !adminClient) return res.status(409).json({ error: 'الطلب القديم غير مدعوم في الدفع التجريبي.' });
        const effectiveSize = requestedPackageSize || (found.directCheckout ? 'small' : '');
        if (!effectiveSize) return res.status(400).json({ error: 'اختر حجم الطرد للشحن.' });
        const rpcArgs = {
          p_order_id: orderId,
          p_package_size: effectiveSize,
          p_photos: validation.value.photos,
          p_video: validation.value.videoUrl,
          p_worker: validation.value.workerName,
          p_order_price: isSellerQuote ? parsedOrderPrice : null,
          p_keep_buyer_approved: !requiresBuyerApproval
        };
        let { error } = await adminClient.rpc('demo_submit_proof', rpcArgs);
        if (error?.code === 'PGRST202' && requiresBuyerApproval) {
          const { p_keep_buyer_approved: _omitted, ...legacyRpcArgs } = rpcArgs;
          ({ error } = await adminClient.rpc('demo_submit_proof', legacyRpcArgs));
        }
        if (error) return demoRpcError(res, error, 'تعذر حفظ الصور وحجم الطرد. تحقق من حالة الطلب.');
        const refreshed = await findOrderWithVisualContext(adminClient, orderId);
        const normalizedRefreshed = normalizeOrderForApi(refreshed.rawOrder, {
          listingPosition: found.listingPosition,
          directCheckout: found.directCheckout
        });
        normalizedRefreshed.packageSize = effectiveSize;
        const safeOrder = buildOrderProofSafePayload(normalizedRefreshed);
        if (!isSellerQuote) {
          delete safeOrder.governorate;
          delete safeOrder.listingPrice;
        } else {
          safeOrder.packageSize = effectiveSize;
        }
        const buyerProofToken = isSellerQuote
          ? signOrderCapabilityToken({
              orderId,
              sellerId: String(found.rawOrder.seller_id || ''),
              purpose: PROOF_TOKEN_PURPOSES.BUYER_PROOF,
              tokenVersion: effectiveCaptureTokenVersion(found),
              env
            })
          : '';
        const buyerProofUrl = buyerProofToken
          ? `${resolveSiteOrigin(req, env)}/order_proof?token=${encodeURIComponent(buyerProofToken)}`
          : '';
        return res.json({
          order: safeOrder,
          quoteMode: isSellerQuote,
          packageSize: effectiveSize,
          demo: { enabled: true, packageSize: effectiveSize },
          ...(buyerProofUrl ? { buyerProofUrl } : {}),
          message: 'تم حفظ السعر والصور وحجم الطرد بنجاح.'
        });
      }

      if (isSellerQuote && !requestedPackageSize) {
        res.status(400).json({ error: 'اختر حجم الطرد للشحن (صغير / متوسط / كبير).' });
        return;
      }

      const nowIso = new Date().toISOString();
      const orderPricePatch = isSellerQuote && parsedOrderPrice !== null ? { listing_price: parsedOrderPrice } : {};
      const packageSizePatch = requestedPackageSize ? { package_size: requestedPackageSize } : {};
      const updatedOrder = await persistOrderVisualProofUpdate(
        adminClient,
        orderId,
        found,
        {
          visual_status: requiresBuyerApproval ? 'pending_buyer_approval' : 'buyer_approved',
          inspection_photos: validation.value.photos,
          inspection_video_url: validation.value.videoUrl,
          worker_name: validation.value.workerName,
          visual_updated_at: nowIso,
          updated_at: nowIso,
          ...orderPricePatch,
          ...packageSizePatch
        },
        {
          id: found.rawOrder.seller_id,
          email: isSellerQuote ? 'seller-quote@souqalasli.com' : 'worker-capture@souqalasli.com',
          action: isSellerQuote ? 'order.seller_quote_submit' : 'order.worker_capture_submit'
        }
      );

      const safeOrder = buildOrderProofSafePayload(updatedOrder);
      if (!isSellerQuote) {
        delete safeOrder.governorate;
        delete safeOrder.listingPrice;
      } else {
        safeOrder.packageSize = updatedOrder.packageSize || requestedPackageSize || null;
      }

      const buyerProofToken = isSellerQuote
        ? signOrderCapabilityToken({
            orderId,
            sellerId: String(found.rawOrder.seller_id || ''),
            purpose: PROOF_TOKEN_PURPOSES.BUYER_PROOF,
            tokenVersion: effectiveCaptureTokenVersion(found),
            env
          })
        : '';
      const buyerProofUrl = buyerProofToken
        ? `${resolveSiteOrigin(req, env)}/order_proof?token=${encodeURIComponent(buyerProofToken)}`
        : '';

      res.status(200).json({
        order: safeOrder,
        quoteMode: isSellerQuote,
        packageSize: updatedOrder.packageSize || requestedPackageSize || null,
        ...(buyerProofUrl ? { buyerProofUrl } : {}),
        message: isSellerQuote
          ? 'تم حفظ السعر والصور وحجم الطرد بنجاح وإتاحة المعاينة للمشتري.'
          : 'تم إرسال صور المعاينة بنجاح وهي جاهزة لإرسالها للمشتري.'
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'order_capture_submit_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر حفظ صور المعاينة حاليًا.' });
    }
  }));

  async function resolveBuyerProofAuth(req, { tokenParam = '', orderIdParam = '' } = {}) {
    const cleanToken = String(tokenParam || '').trim();
    if (cleanToken) {
      const verified = verifyOrderCapabilityToken(cleanToken, {
        expectedPurpose: PROOF_TOKEN_PURPOSES.BUYER_PROOF,
        env
      });
      if (!verified.valid) {
        return { ok: false, status: 401, error: 'رابط المعاينة غير صالح أو منتهي الصلاحية.' };
      }
      return { ok: true, mode: 'token', orderId: verified.payload.orderId, verified };
    }

    const claims = await tryAuthenticateOptionalUser(req);
    const cleanOrderId = String(orderIdParam || '').trim();
    if (!claims?.uid || !isValidUuid(cleanOrderId)) {
      return { ok: false, status: 401, error: 'مطلوب رابط معاينة صالح أو تسجيل الدخول بحساب المشتري.' };
    }
    return { ok: true, mode: 'buyer_auth', orderId: cleanOrderId, buyerUid: claims.uid };
  }

  // GET /api/order-proof?token=... OR ?orderId=... (authenticated buyer)
  instance.get('/api/order-proof', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const authRes = await resolveBuyerProofAuth(req, {
      tokenParam: req.query.token,
      orderIdParam: req.query.orderId
    });
    if (!authRes.ok) {
      res.status(authRes.status).json({ error: authRes.error });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, authRes.orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (authRes.mode === 'token' && !captureTokenMatchesOrder(authRes.verified, found)) {
        res.status(401).json({ error: 'رابط المعاينة غير صالح أو تم إلغاؤه.' });
        return;
      }

      if (authRes.mode === 'buyer_auth') {
        const ownerBuyerId = found.claimedBuyerId || found.rawOrder.buyer_id || '';
        if (String(ownerBuyerId) !== String(authRes.buyerUid)) {
          res.status(403).json({ error: 'غير مصرح لك بعرض معاينة هذا الطلب.' });
          return;
        }
      }

      const order = normalizeOrderForApi(found.rawOrder, {
        shippingOverride: found.shippingOverride,
        visualOverride: found.visualOverride,
        claimedBuyerId: found.claimedBuyerId,
        listingPosition: found.listingPosition,
        directCheckout: found.directCheckout
      });

      if (demoCheckoutEnabled && !found.dbOrder) return res.status(409).json({ error: 'الطلب القديم غير مدعوم في الدفع التجريبي.' });
      res.status(200).json({ order: buildOrderProofSafePayload(order), demo: demoCheckoutEnabled ? await demoCheckoutState(adminClient, order) : null });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'order_proof_load_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تحميل معاينة الطلب حاليًا.' });
    }
  }));

  // POST /api/order-proof/decision — Buyer approves captured part for shipping or requests reshoot
  instance.post('/api/order-proof/decision', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const authRes = await resolveBuyerProofAuth(req, {
      tokenParam: req.body?.token,
      orderIdParam: req.body?.orderId
    });
    if (!authRes.ok) {
      res.status(authRes.status).json({ error: authRes.error });
      return;
    }

    const validation = validateBuyerProofDecisionPayload(req.body || {});
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, authRes.orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (authRes.mode === 'token' && !captureTokenMatchesOrder(authRes.verified, found)) {
        res.status(401).json({ error: 'رابط المعاينة غير صالح أو تم إلغاؤه.' });
        return;
      }

      if (authRes.mode === 'buyer_auth') {
        const ownerBuyerId = found.claimedBuyerId || found.rawOrder.buyer_id || '';
        if (String(ownerBuyerId) !== String(authRes.buyerUid)) {
          res.status(403).json({ error: 'غير مصرح لك بتأكيد معاينة هذا الطلب.' });
          return;
        }
      }

      const currentOrder = normalizeOrderForApi(found.rawOrder, {
        shippingOverride: found.shippingOverride,
        visualOverride: found.visualOverride,
        claimedBuyerId: found.claimedBuyerId,
        listingPosition: found.listingPosition
      });
      if (currentOrder.status === 'cancelled' || currentOrder.status === 'declined') {
        res.status(400).json({ error: 'لا يمكن تعديل معاينة طلب ملغي.' });
        return;
      }
      if (currentOrder.inspectionPhotos.length === 0 && !currentOrder.inspectionVideoUrl) {
        res.status(400).json({ error: 'لم يرفع التاجر صور المعاينة لهذا الطلب بعد.' });
        return;
      }

      if (demoCheckoutEnabled) {
        if (!found.dbOrder || !adminClient) return res.status(409).json({ error: 'الطلب القديم غير مدعوم في الدفع التجريبي.' });
        const { error } = await adminClient.rpc('demo_decide_proof', { p_order_id: authRes.orderId, p_decision: validation.value.decision });
        if (error) return demoRpcError(res, error, 'تعذر تسجيل القرار. تحقق من حالة الطلب وحدّث الصفحة.');
        const refreshed = await findOrderWithVisualContext(adminClient, authRes.orderId);
        const order = normalizeOrderForApi(refreshed.rawOrder, { claimedBuyerId: found.claimedBuyerId, listingPosition: found.listingPosition });
        return res.json({ order: buildOrderProofSafePayload(order), demo: await demoCheckoutState(adminClient, order),
          message: validation.value.decision === 'approve' ? 'تم تأكيد المعاينة. أكمل الدفع.' : 'تم طلب إعادة التصوير.' });
      }

      const nowIso = new Date().toISOString();
      const nextShippingStatus = validation.value.visualStatus === 'buyer_approved' &&
        currentOrder.shippingStatus === 'pending_confirmation'
        ? 'ready_for_pickup'
        : currentOrder.shippingStatus;

      const updatedOrder = await persistOrderVisualProofUpdate(
        adminClient,
        authRes.orderId,
        found,
        {
          visual_status: validation.value.visualStatus,
          buyer_decision_at: nowIso,
          updated_at: nowIso,
          ...(nextShippingStatus !== currentOrder.shippingStatus ? { shipping_status: nextShippingStatus } : {})
        },
        {
          id: authRes.buyerUid || currentOrder.sellerId,
          email: 'buyer-proof@souqalasli.com',
          action: validation.value.decision === 'approve' ? 'order.buyer_proof_approve' : 'order.buyer_proof_reshoot'
        }
      );

      res.status(200).json({
        order: buildOrderProofSafePayload(updatedOrder),
        message: validation.value.decision === 'approve'
          ? 'تمت الموافقة! جارٍ تجهيز القطعة للشحن.'
          : 'تم إرسال طلب إعادة تصوير القطعة للتاجر.'
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'order_proof_decision_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تسجيل قرار المعاينة حاليًا.' });
    }
  }));

  // POST /api/seller/orders/:orderId/promote-photo — Seller optionally copies a clean order inspection photo to parent listing
  instance.post('/api/seller/orders/:orderId/promote-photo', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const orderId = String(req.params.orderId || '').trim();
    if (!isValidUuid(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    const rawPhotoInputs = Array.isArray(req.body?.photoUrls) && req.body.photoUrls.length > 0
      ? req.body.photoUrls
      : (req.body?.photoUrl ? [req.body.photoUrl] : []);
    const candidatePhotoUrls = [];
    for (const rawUrl of rawPhotoInputs) {
      const safe = sanitizeInspectionMediaUrl(rawUrl);
      if (safe && !candidatePhotoUrls.includes(safe)) {
        candidatePhotoUrls.push(safe);
      }
    }
    if (candidatePhotoUrls.length === 0) {
      res.status(400).json({ error: 'رابط الصورة غير صالح.' });
      return;
    }

    const rawScope = String(req.body?.scope || 'similar').trim().toLowerCase();
    const scope = rawScope === 'listing' ? 'listing' : 'similar';

    try {
      const found = await findOrderWithVisualContext(adminClient, orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (String(found.rawOrder.seller_id || '') !== String(ctx.claims.uid)) {
        res.status(403).json({ error: 'غير مصرح لك بتعديل إعلان هذا الطلب.' });
        return;
      }
      const order = normalizeOrderForApi(found.rawOrder, {
        visualOverride: found.visualOverride
      });
      const validOrderPhotos = candidatePhotoUrls.filter(url => order.inspectionPhotos.includes(url));
      if (validOrderPhotos.length !== candidatePhotoUrls.length) {
        res.status(400).json({ error: 'الصورة المختارة غير مرتبطة بمعاينة هذا الطلب.' });
        return;
      }

      const { data: listing, error: listErr } = await adminClient
        .from('listings')
        .select('id, seller_id, make, model, category, subcategory, position, part_name, part_number, photo_urls')
        .eq('id', order.listingId)
        .maybeSingle();

      if (listErr) throw listErr;
      if (!listing || String(listing.seller_id || '') !== String(ctx.claims.uid)) {
        res.status(404).json({ error: 'الإعلان المرتبط بالطلب غير موجود.' });
        return;
      }

      const nowIso = new Date().toISOString();
      if (scope === 'listing') {
        const merged = mergeListingPhotoUrls(listing.photo_urls, validOrderPhotos, MAX_LISTING_PHOTOS);
        const currentCount = Array.isArray(listing.photo_urls) ? listing.photo_urls.length : 0;
        if (!merged.added && currentCount >= MAX_LISTING_PHOTOS && validOrderPhotos.some(u => !(listing.photo_urls || []).includes(u))) {
          res.status(400).json({ error: `يحتوي الإعلان بالفعل على الحد الأقصى للصور (${MAX_LISTING_PHOTOS} صور).` });
          return;
        }
        if (merged.added) {
          const { error: updateErr } = await adminClient
            .from('listings')
            .update({ photo_urls: merged.photoUrls, updated_at: nowIso })
            .eq('id', listing.id);
          if (updateErr) throw updateErr;
        }
        res.status(200).json({
          scope: 'listing',
          photoUrls: merged.photoUrls,
          added: merged.added,
          updatedListingsCount: merged.added ? 1 : 0,
          updatedListingIds: merged.added ? [listing.id] : []
        });
        return;
      }

      const { data: sellerListings, error: sellerListErr } = await adminClient
        .from('listings')
        .select('id, seller_id, make, model, category, subcategory, position, part_name, part_number, photo_urls')
        .eq('seller_id', ctx.claims.uid);

      if (sellerListErr) throw sellerListErr;

      const allSellerRows = Array.isArray(sellerListings) && sellerListings.length > 0 ? sellerListings : [listing];
      const matchingRows = allSellerRows.filter(candidate => isSimilarSellerListing(listing, candidate));
      if (!matchingRows.some(row => row.id === listing.id)) {
        matchingRows.unshift(listing);
      }

      let primaryPhotoUrls = Array.isArray(listing.photo_urls) ? [...listing.photo_urls] : [];
      const updatedListingIds = [];

      for (const targetRow of matchingRows) {
        const merged = mergeListingPhotoUrls(targetRow.photo_urls, validOrderPhotos, MAX_LISTING_PHOTOS);
        if (targetRow.id === listing.id) {
          primaryPhotoUrls = merged.photoUrls;
        }
        if (!merged.added) continue;
        const { error: rowUpdateErr } = await adminClient
          .from('listings')
          .update({ photo_urls: merged.photoUrls, updated_at: nowIso })
          .eq('id', targetRow.id)
          .eq('seller_id', ctx.claims.uid);
        if (rowUpdateErr) throw rowUpdateErr;
        updatedListingIds.push(targetRow.id);
      }

      res.status(200).json({
        scope: 'similar',
        photoUrls: primaryPhotoUrls,
        added: updatedListingIds.length > 0,
        updatedListingsCount: updatedListingIds.length,
        updatedListingIds
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_promote_order_photo_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        orderId,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر حفظ الصورة في الإعلان حاليًا.' });
    }
  }));

  // GET /api/admin/shipping-orders — Admin Nationwide Orders & Shipping Monitor
  instance.get('/api/admin/shipping-orders', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    try {
      const { guestOrders, shippingOverrides, orderClaims } = await hydrateFallbackOrderStore(adminClient);

      const [{ data: dbOrders, error: ordersErr }, { data: sellerProfiles }] = await Promise.all([
        adminClient
          .from('orders')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(1000),
        adminClient
          .from('seller_profiles')
          .select('id, store_name, phone')
          .limit(1000)
      ]);

      if (ordersErr) {
        throw ordersErr;
      }

      const sellerMap = new Map();
      for (const sp of Array.isArray(sellerProfiles) ? sellerProfiles : []) {
        sellerMap.set(sp.id, sp);
      }

      const byId = new Map();
      for (const row of Array.isArray(dbOrders) ? dbOrders : []) {
        const sp = sellerMap.get(row.seller_id);
        byId.set(row.id, normalizeOrderForApi(row, {
          shippingOverride: shippingOverrides.get(row.id) || null,
          claimedBuyerId: orderClaims.get(row.id) || row.buyer_id || null,
          sellerPhone: sp?.phone || ''
        }));
      }

      for (const [orderId, record] of guestOrders.entries()) {
        if (byId.has(orderId)) continue;
        const sp = sellerMap.get(record.seller_id);
        byId.set(orderId, normalizeOrderForApi(record, {
          shippingOverride: shippingOverrides.get(orderId) || null,
          claimedBuyerId: orderClaims.get(orderId) || record.buyer_id || null,
          sellerPhone: sp?.phone || record.seller_phone || ''
        }));
      }

      let merged = Array.from(byId.values()).sort((a, b) => {
        const ta = new Date(a.createdAt || 0).getTime();
        const tb = new Date(b.createdAt || 0).getTime();
        return tb - ta;
      });

      const summary = {
        total: merged.length,
        pending_confirmation: 0,
        ready_for_pickup: 0,
        in_transit: 0,
        delivered: 0,
        cancelled: 0
      };
      for (const order of merged) {
        if (summary[order.shippingStatus] !== undefined) {
          summary[order.shippingStatus] += 1;
        }
      }

      const statusFilter = String(req.query.shippingStatus || '').trim().toLowerCase();
      if (statusFilter && statusFilter !== 'all') {
        merged = merged.filter(o => o.shippingStatus === statusFilter);
      }

      const govFilter = String(req.query.governorate || '').trim();
      if (govFilter && govFilter !== 'all') {
        merged = merged.filter(o => o.governorate === govFilter);
      }

      const searchQuery = String(req.query.q || '').trim().toLowerCase();
      if (searchQuery) {
        merged = merged.filter(o => [
          o.orderNumber,
          o.partName,
          o.sellerName,
          o.sellerPhone,
          o.buyerName,
          o.buyerContact,
          o.governorate,
          o.trackingCode
        ].join(' ').toLowerCase().includes(searchQuery));
      }

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({ orders: merged, summary });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_shipping_orders_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'Unable to load shipping orders right now.' });
    }
  }));

  // PATCH /api/admin/orders/:orderId/shipping — Admin updates shipping_status, tracking_code, monitoring_notes
  instance.patch('/api/admin/orders/:orderId/shipping', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const orderId = String(req.params.orderId || '').trim();
    if (!isValidUuid(orderId)) {
      res.status(400).json({ error: 'Invalid order ID format.' });
      return;
    }

    const validation = validateShippingUpdatePayload(req.body || {});
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    try {
      const { guestOrders, shippingOverrides, orderClaims } = await hydrateFallbackOrderStore(adminClient);
      const { data: dbOrder, error: lookupErr } = await adminClient
        .from('orders')
        .select('*')
        .eq('id', orderId)
        .maybeSingle();

      if (lookupErr && !isMissingOrderShippingSchemaError(lookupErr)) {
        throw lookupErr;
      }

      const fallbackOrder = guestOrders.get(orderId) || null;
      const existingOrder = dbOrder || fallbackOrder;
      if (!existingOrder) {
        res.status(404).json({ error: 'Order record not found.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const prevOverride = shippingOverrides.get(orderId) || {};
      const nextShippingStatus = validation.value.shippingStatus !== undefined
        ? validation.value.shippingStatus
        : normalizeShippingStatus(prevOverride.shippingStatus ?? existingOrder.shipping_status, existingOrder.status);
      const nextTrackingCode = validation.value.trackingCode !== undefined
        ? validation.value.trackingCode
        : String(prevOverride.trackingCode ?? existingOrder.tracking_code ?? '').trim();
      const nextMonitoringNotes = validation.value.monitoringNotes !== undefined
        ? validation.value.monitoringNotes
        : String(prevOverride.monitoringNotes ?? existingOrder.monitoring_notes ?? '').trim();

      let updatedRow = existingOrder;
      let persistedInTable = false;

      if (dbOrder) {
        const patch = {
          shipping_status: nextShippingStatus,
          tracking_code: nextTrackingCode,
          monitoring_notes: nextMonitoringNotes,
          updated_at: nowIso
        };
        if (nextShippingStatus === 'delivered' && !dbOrder.delivered_at) {
          patch.delivered_at = nowIso;
        }

        const { data: updatedDb, error: updateErr } = await adminClient
          .from('orders')
          .update(patch)
          .eq('id', orderId)
          .select('*')
          .single();

        if (!updateErr && updatedDb) {
          updatedRow = updatedDb;
          persistedInTable = true;
        } else if (updateErr && !isMissingOrderShippingSchemaError(updateErr)) {
          throw updateErr;
        }
      }

      if (!persistedInTable) {
        const override = {
          ...prevOverride,
          shippingStatus: nextShippingStatus,
          trackingCode: nextTrackingCode,
          monitoringNotes: nextMonitoringNotes,
          updatedAt: nowIso
        };
        fallbackShippingOverridesMemory.set(orderId, override);
        if (fallbackGuestOrdersMemory.has(orderId)) {
          fallbackGuestOrdersMemory.set(orderId, {
            ...fallbackGuestOrdersMemory.get(orderId),
            shipping_status: nextShippingStatus,
            tracking_code: nextTrackingCode,
            monitoring_notes: nextMonitoringNotes,
            updated_at: nowIso
          });
        }
        await writeAdminAuditLog(
          adminClient,
          {
            adminId: ctx.claims.uid,
            adminEmail: ctx.access.email,
            action: 'order.shipping_update',
            targetType: FALLBACK_ORDER_SHIPPING_TARGET,
            targetId: orderId,
            details: override
          },
          { logger }
        );
      } else {
        await writeAdminAuditLog(
          adminClient,
          {
            adminId: ctx.claims.uid,
            adminEmail: ctx.access.email,
            action: 'order.shipping_update',
            targetType: 'order',
            targetId: orderId,
            details: {
              orderNumber: updatedRow.order_number || null,
              shippingStatus: nextShippingStatus,
              trackingCode: nextTrackingCode || null
            }
          },
          { logger }
        );
      }

      const normalized = normalizeOrderForApi(updatedRow, {
        shippingOverride: persistedInTable ? null : {
          shippingStatus: nextShippingStatus,
          trackingCode: nextTrackingCode,
          monitoringNotes: nextMonitoringNotes,
          updatedAt: nowIso
        },
        claimedBuyerId: orderClaims.get(orderId) || updatedRow.buyer_id || null
      });

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({ order: normalized });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_order_shipping_update_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'Unable to update shipping monitoring details right now.' });
    }
  }));

  // SEO crawl directives, dynamic XML sitemap, and server-side share
  // previews (meta/OG/Twitter/JSON-LD) for product + seller pages so
  // WhatsApp/Google crawlers — which do not run our JS — see the real
  // part photo, price and seller instead of generic site defaults.
  const seoTemplateCache = new Map();
  async function loadSeoTemplate(filePath) {
    if (!seoTemplateCache.has(filePath)) {
      seoTemplateCache.set(filePath, readFile(filePath, 'utf8'));
    }
    try {
      return await seoTemplateCache.get(filePath);
    } catch (err) {
      seoTemplateCache.delete(filePath);
      throw err;
    }
  }

  function getSeoAdminClient() {
    try {
      return getAdminClient(env);
    } catch {
      return null;
    }
  }

  const SEO_LISTING_SELECT_TIERS = [
    'id, seller_id, seller_profile_id, part_name, part_number, make, model, year, category, condition, price, quantity, reserved_quantity, track_inventory, warranty_days, photo_urls, seller_name, seller_location, fitment_evidence, status, is_available, created_at, updated_at',
    'id, seller_id, seller_profile_id, part_name, part_number, make, model, year, category, condition, price, quantity, reserved_quantity, track_inventory, warranty_days, photo_urls, seller_name, seller_location, fitment_evidence, status, is_available, created_at'
  ];

  function isMissingSeoColumnError(error) {
    const code = String(error?.code || '');
    return code === '42703' || code === 'PGRST204';
  }

  async function fetchSeoListing(adminClient, listingId) {
    let lastError = null;
    for (const selectColumns of SEO_LISTING_SELECT_TIERS) {
      const { data, error } = await adminClient
        .from('listings')
        .select(selectColumns)
        .eq('id', listingId)
        .maybeSingle();
      if (!error) return data || null;
      lastError = error;
      if (!isMissingSeoColumnError(error)) throw error;
    }
    if (lastError) throw lastError;
    return null;
  }

  // Only a verified, non-suspended seller makes a listing public — the same
  // gate the product page applies before showing a part to buyers.
  async function fetchSeoSellerForListing(adminClient, listing) {
    const candidateIds = [...new Set(
      [listing?.seller_profile_id, listing?.seller_id]
        .map(id => String(id || '').trim())
        .filter(id => isSeoUuid(id))
    )];
    for (const sellerId of candidateIds) {
      const profiles = await loadActiveSellerProfiles(adminClient, { sellerId });
      if (profiles[0] && isPublicSellerRow(profiles[0])) return profiles[0];
    }
    return null;
  }

  async function countSellerActiveListings(adminClient, sellerId) {
    try {
      const { data, error } = await adminClient
        .from('listings')
        .select('id, seller_id, seller_profile_id, quantity, reserved_quantity, track_inventory, status, is_available')
        .eq('seller_id', sellerId)
        .eq('status', 'approved')
        .eq('is_available', true)
        .limit(1000);
      if (error) throw error;
      const verified = new Set([String(sellerId)]);
      return (Array.isArray(data) ? data : [])
        .filter(row => isPublicListingRow(row, verified)).length;
    } catch {
      return null;
    }
  }

  async function resolveSeoForRequest(req, kind) {
    const origin = resolveSeoOrigin(req, env);
    if (kind === 'listing-collection') {
      return {
        seo: buildListingCollectionSeo({ origin, query: req.query || {} }),
        noindex: false
      };
    }
    const rawId = kind === 'seller'
      ? (req.query?.id || req.query?.sellerId)
      : (req.query?.id || req.query?.listingId || req.query?.productId || req.query?.partId);
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    const fallback = buildFallbackSeo({ origin, kind });
    if (!id) return { seo: fallback, noindex: false };
    // Dummy/demo ids and malformed ids never leak into previews.
    if (!isSeoUuid(id)) return { seo: fallback, noindex: true };

    const adminClient = getSeoAdminClient();
    if (!adminClient) return { seo: fallback, noindex: false };

    try {
      if (kind === 'seller') {
        const profiles = await loadActiveSellerProfiles(adminClient, { sellerId: id });
        const seller = profiles[0] || null;
        if (!seller || !isPublicSellerRow(seller)) return { seo: fallback, noindex: true };
        const activeListingsCount = await countSellerActiveListings(adminClient, id);
        return { seo: buildSellerSeo({ seller, origin, activeListingsCount }), noindex: false };
      }
      const listing = await fetchSeoListing(adminClient, id);
      if (!listing || !isPublicListingRow(listing)) return { seo: fallback, noindex: true };
      const seller = await fetchSeoSellerForListing(adminClient, listing);
      if (!seller) return { seo: fallback, noindex: true };
      return { seo: buildListingSeo({ listing, seller, origin }), noindex: false };
    } catch (err) {
      // A transient DB failure must not noindex a real listing or leak a
      // draft: serve honest site defaults and let crawlers retry.
      logger?.warn?.(`SEO meta lookup failed (${kind}): ${err?.message || err}`);
      return { seo: fallback, noindex: false };
    }
  }

  async function sendSeoPage(req, res, next, { kind, filePath }) {
    try {
      const [{ seo, noindex }, template] = await Promise.all([
        resolveSeoForRequest(req, kind),
        loadSeoTemplate(filePath)
      ]);
      if (req.timedOut || res.headersSent) return;
      res.set('Link', `<${seo.canonical}>; rel="canonical"`);
      res.set('Cache-Control', 'public, max-age=0, must-revalidate');
      if (noindex) res.set('X-Robots-Tag', 'noindex, follow');
      res.set('Content-Type', 'text/html; charset=utf-8');
      res.status(200).send(injectSeoMeta(template, seo, { noindex }));
    } catch (err) {
      if (res.headersSent) return;
      next(err);
    }
  }

  instance.get('/robots.txt', (req, res) => {
    const origin = resolveSeoOrigin(req, env);
    res.set('Cache-Control', resolveCacheControl('/robots.txt'));
    res.status(200).type('text/plain; charset=utf-8').send([
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /architecture',
      'Disallow: /api/',
      'Disallow: /auth/',
      'Disallow: /login',
      'Disallow: /account_access',
      'Disallow: /buyer_account',
      'Disallow: /seller_account',
      'Disallow: /seller_dashboard',
      'Disallow: /seller_orders',
      'Disallow: /seller_products',
      'Disallow: /seller_product_creation',
      'Disallow: /seller_product_import',
      'Disallow: /seller_bulk_photo',
      'Disallow: /order_capture',
      'Disallow: /seller_quote',
      'Disallow: /order_proof',
      '',
      `Sitemap: ${origin}/sitemap.xml`,
      ''
    ].join('\n'));
  });

  // Bounded in-memory sitemap cache: crawlers poll this URL and the DB
  // queries behind it are the widest public reads we serve.
  let sitemapCache = { origin: '', xml: '', expiresAt: 0 };
  const SITEMAP_CACHE_TTL_MS = 5 * 60 * 1000;

  async function fetchSitemapRows(adminClient) {
    const sellerSelectTiers = [
      'id, is_verified, is_suspended, created_at, updated_at',
      'id, is_verified, is_suspended, created_at',
      'id, is_verified, created_at'
    ];
    const listingSelectTiers = [
      'id, seller_id, seller_profile_id, quantity, reserved_quantity, track_inventory, status, is_available, created_at, updated_at',
      'id, seller_id, seller_profile_id, quantity, reserved_quantity, track_inventory, status, is_available, created_at'
    ];
    const runTiered = async (table, tiers, apply) => {
      let lastError = null;
      for (const selectColumns of tiers) {
        const { data, error } = await apply(adminClient.from(table).select(selectColumns));
        if (!error) return Array.isArray(data) ? data : [];
        lastError = error;
        if (!isMissingSeoColumnError(error)) throw error;
      }
      if (lastError) throw lastError;
      return [];
    };
    const [sellers, listings] = await Promise.all([
      runTiered('seller_profiles', sellerSelectTiers, query =>
        query.eq('is_verified', true).order('created_at', { ascending: false }).limit(SITEMAP_SELLER_CAP)),
      runTiered('listings', listingSelectTiers, query =>
        query.eq('status', 'approved').eq('is_available', true)
          .order('created_at', { ascending: false }).limit(SITEMAP_LISTING_CAP))
    ]);
    return { sellers, listings };
  }

  instance.get('/sitemap.xml', asyncHandler(async (req, res) => {
    const origin = resolveSeoOrigin(req, env);
    if (sitemapCache.xml && sitemapCache.origin === origin && Date.now() < sitemapCache.expiresAt) {
      res.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      res.status(200).type('application/xml; charset=utf-8').send(sitemapCache.xml);
      return;
    }
    let xml;
    let complete = false;
    const adminClient = getSeoAdminClient();
    if (adminClient) {
      try {
        const { sellers, listings } = await fetchSitemapRows(adminClient);
        xml = buildSitemapXml({ origin, listings, sellers });
        complete = true;
      } catch (err) {
        logger?.warn?.(`Sitemap dynamic rows unavailable: ${err?.message || err}`);
      }
    }
    if (!xml) xml = buildSitemapXml({ origin, listings: [], sellers: [] });
    if (complete) {
      sitemapCache = { origin, xml, expiresAt: Date.now() + SITEMAP_CACHE_TTL_MS };
    }
    if (req.timedOut || res.headersSent) return;
    // Static-only fallback gets a short cache so real URLs appear quickly
    // once the DB is reachable again.
    res.set('Cache-Control', complete
      ? 'public, max-age=3600, stale-while-revalidate=86400'
      : 'public, max-age=60');
    res.status(200).type('application/xml; charset=utf-8').send(xml);
  }));

  const setCanonicalLink = (req, res, canonicalPath) => {
    const origin = resolveSiteOrigin(req, env);
    res.set('Link', `<${origin}${canonicalPath}>; rel="canonical"`);
  };

  // Explicit clean routes for marketplace pages
  instance.get(['/', '/index.html', '/home', '/home/', '/home_page', '/home_page/'], (req, res, next) => {
    setCanonicalLink(req, res, '/');
    sendStaticFile(res, path.join(__dirname, 'home_page', 'code.html'), next);
  });

  instance.get(['/listing', '/listing/', '/listing_page', '/listing_page/', '/parts', '/parts/'], (req, res, next) => {
    void sendSeoPage(req, res, next, {
      kind: 'listing-collection',
      filePath: path.join(__dirname, 'listing_page', 'code.html')
    });
  });

  instance.get(['/sellers', '/sellers/', '/sellers_page', '/sellers_page/'], (req, res, next) => {
    setCanonicalLink(req, res, '/sellers');
    sendStaticFile(res, path.join(__dirname, 'sellers_page', 'code.html'), next);
  });

  instance.get(['/seller_profile', '/seller_profile/', '/merchant', '/merchant/'], (req, res, next) => {
    void sendSeoPage(req, res, next, {
      kind: 'seller',
      filePath: path.join(__dirname, 'seller_profile', 'code.html')
    });
  });

  instance.get(['/product', '/product/', '/product_info_page', '/product_info_page/'], (req, res, next) => {
    void sendSeoPage(req, res, next, {
      kind: 'product',
      filePath: path.join(__dirname, 'product_info_page', 'code.html')
    });
  });

  instance.get(['/explorer', '/explorer/', '/visual_finder', '/visual_finder/'], (req, res, next) => {
    setCanonicalLink(req, res, '/explorer');
    sendStaticFile(res, path.join(__dirname, 'visual_finder', 'code.html'), next);
  });

  instance.get(['/admin', '/admin/'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    sendStaticFile(res, path.join(__dirname, 'admin', 'code.html'), next);
  });

  // Standalone interactive architecture explorer (route-scoped CSP for Mermaid CDN + inline scripts/styles)
  instance.get(['/architecture', '/architecture/'], (req, res, next) => {
    const configuredCsp = typeof env.CSP_HEADER_VALUE === 'string' ? env.CSP_HEADER_VALUE.trim() : '';
    const frameDirective = /^frame-ancestors\s+/i.test(configuredCsp)
      ? configuredCsp.replace(/;?\s*$/, ';')
      : "frame-ancestors 'none';";
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.set('Cache-Control', 'no-cache');
    res.set(
      'Content-Security-Policy',
      `${frameDirective} default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'self';`
    );
    sendStaticFile(res, path.join(__dirname, 'docs', 'architecture.html'), next);
  });

  instance.get(['/login', '/login/', '/login/code.html', '/login/index.html'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    const returnTo = typeof req.query.returnTo === 'string' ? req.query.returnTo : '';
    const sellerEntry = req.query.role === 'seller' ||
      (req.query.role !== 'buyer' && (req.query.mode === 'register' && !req.query.productId && req.query.intent !== 'order_with_media' ||
        /^\/(?:seller(?:_dashboard|_account|_orders|_products|_product_creation|_product_import)?)(?:[/?#]|$)/.test(returnTo)));
    sendStaticFile(res, path.join(__dirname, sellerEntry ? 'login' : 'buyer_account', 'code.html'), next);
  });

  instance.get(['/auth/callback', '/auth/callback/'], (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.status(200).type('html; charset=utf-8').send(renderOAuthCallbackHtml());
  });

  instance.get(['/account_access', '/account_access/', '/account_access/code.html', '/account_access/index.html'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    sendStaticFile(res, path.join(__dirname, req.query.role === 'seller' ? 'login' : 'buyer_account', 'code.html'), next);
  });

  instance.get(['/buyer_account', '/buyer_account/'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    sendStaticFile(res, path.join(__dirname, 'buyer_account', 'code.html'), next);
  });

  instance.get(['/seller_account', '/seller_account/'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    sendStaticFile(res, path.join(__dirname, 'seller_account', 'code.html'), next);
  });

  instance.get(['/seller', '/seller/', '/seller_dashboard', '/seller_dashboard/', '/seller_orders', '/seller_orders/', '/seller_products', '/seller_products/'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    sendStaticFile(res, path.join(__dirname, 'seller_dashboard', 'code.html'), next);
  });

  instance.get(['/seller_product_creation', '/seller_product_creation/', '/seller/create'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    sendStaticFile(res, path.join(__dirname, 'seller_product_creation', 'code.html'), next);
  });

  instance.get(['/seller_product_import', '/seller_product_import/', '/seller/import'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    sendStaticFile(res, path.join(__dirname, 'seller_product_import', 'code.html'), next);
  });

  instance.get(['/seller_bulk_photo', '/seller_bulk_photo/', '/seller/bulk-photos'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    sendStaticFile(res, path.join(__dirname, 'seller_bulk_photo', 'code.html'), next);
  });

  instance.get(['/order_capture', '/order_capture/', '/capture_order', '/capture_order/', '/seller_quote', '/seller_quote/'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    sendStaticFile(res, path.join(__dirname, 'order_capture', 'code.html'), next);
  });

  instance.get(['/order_proof', '/order_proof/', '/buyer_proof', '/buyer_proof/'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    sendStaticFile(res, path.join(__dirname, 'order_proof', 'code.html'), next);
  });

  instance.get(['/supabase-client.js', '/login/supabase-client.js'], (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'supabase-client.js'), next);
  });

  instance.get('/src/lib/supabase.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'supabase.js'), next);
  });

  instance.get('/src/lib/vehicle-catalog.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'vehicle-catalog.js'), next);
  });

  instance.get('/src/lib/vehicle-combobox.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'vehicle-combobox.js'), next);
  });

  instance.get('/src/lib/dummy-catalog.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'dummy-catalog.js'), next);
  });

  instance.get('/src/lib/seller-specialties.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'seller-specialties.js'), next);
  });

  instance.get('/src/lib/part-placeholders.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'part-placeholders.js'), next);
  });

  instance.get('/src/lib/ratings.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'ratings.js'), next);
  });

  instance.get('/src/lib/photo-response-badge.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'photo-response-badge.js'), next);
  });

  instance.get('/src/lib/warranty-policy.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'warranty-policy.js'), next);
  });

  instance.get('/src/lib/part-condition.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'part-condition.js'), next);
  });

  instance.get('/src/lib/seller-location-map.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'seller-location-map.js'), next);
  });

  instance.get('/src/lib/nested-vehicle-search.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'nested-vehicle-search.js'), next);
  });

  instance.get('/src/lib/supply-moderation.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'supply-moderation.js'), next);
  });

  instance.get('/src/lib/seller-onboarding-checklist.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'seller-onboarding-checklist.js'), next);
  });

  instance.get('/src/lib/seller-first-steps.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'seller-first-steps.js'), next);
  });

  instance.get('/src/lib/creation-wizard.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'creation-wizard.js'), next);
  });

  instance.get('/src/lib/optional-price.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'optional-price.js'), next);
  });

  instance.get('/src/lib/photo-prefill.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'photo-prefill.js'), next);
  });

  instance.get('/src/lib/saved-car.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'saved-car.js'), next);
  });

  instance.get('/src/lib/saved-car-ui.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'saved-car-ui.js'), next);
  });

  instance.get('/src/lib/image-compress.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'image-compress.js'), next);
  });

  instance.get('/src/lib/bulk-photo-listing.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'bulk-photo-listing.js'), next);
  });

  instance.get('/src/lib/visual-diagrams.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'visual-diagrams.js'), next);
  });

  instance.get('/src/data/visualDiagrams.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'data', 'visualDiagrams.js'), next);
  });

  instance.get('/src/data/engineDisplacements.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'data', 'engineDisplacements.js'), next);
  });

  instance.get('/downloads/parts-onboarding-categories.docx', (req, res, next) => {
    const filePath = path.join(__dirname, 'public', 'downloads', 'parts-onboarding-categories.docx');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', 'attachment; filename="parts-onboarding-categories.docx"');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(filePath, (err) => {
      if (err) next(err);
    });
  });

  const ALLOWED_DIAGRAM_FILES = new Set([
    'full-car.jpg',
    'engine.jpg',
    'suspension.jpg',
    'brakes.jpg',
    'cooling.jpg',
    'ac.jpg',
    'electrical.jpg',
    'body.jpg',
    'lights.jpg',
    'interior.jpg',
    'fuel.jpg'
  ]);
  instance.get('/diagrams/:filename', (req, res, next) => {
    const filename = String(req.params.filename || '').trim();
    if (!ALLOWED_DIAGRAM_FILES.has(filename)) {
      res.status(404).type('text/plain').send('Not Found');
      return;
    }
    sendStaticFile(res, path.join(__dirname, 'public', 'diagrams', filename), next);
  });

  for (const workshopModule of ['workshop-trade.js', 'cart-ui.js', 'favourite-sellers-ui.js']) {
    instance.get(`/src/lib/${workshopModule}`, (req, res, next) => {
      sendStaticFile(res, path.join(__dirname, 'src', 'lib', workshopModule), next);
    });
  }

  instance.get('/src/lib/product-card.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'product-card.js'), next);
  });

  for (const listingModule of ['listing-data.js', 'listing-query.js', 'listing-library.js', 'listing-top-filters.js']) {
    instance.get(`/src/lib/${listingModule}`, (req, res, next) => {
      sendStaticFile(res, path.join(__dirname, 'src', 'lib', listingModule), next);
    });
  }

  instance.get('/src/lib/handwritten-sheet-scanner.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'handwritten-sheet-scanner.js'), next);
  });

  instance.get('/src/lib/order-leads-shipping.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'order-leads-shipping.js'), next);
  });

  instance.get('/src/lib/order-visual-proof.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'order-visual-proof.js'), next);
  });

  instance.get('/src/lib/quick-import-presets.js', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'lib', 'quick-import-presets.js'), next);
  });

  instance.get('/assets/part-placeholders/:slug.svg', (req, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    if (!isValidPartPlaceholderSlug(slug)) {
      res.status(404).type('text/plain').send('Not Found');
      return;
    }
    res.set('Content-Type', 'image/svg+xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.set('X-Content-Type-Options', 'nosniff');
    res.status(200).send(renderPartPlaceholderSvg(slug));
  });

  instance.get('/src/data/egypt-vehicles.json', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'data', 'egypt-vehicles.json'), next);
  });

  instance.get('/vendor/supabase.js', (req, res, next) => {
    res.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    sendStaticFile(res, path.join(__dirname, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js'), next);
  });

  instance.get(['/seller-locale.js', '/login/seller-locale.js'], (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'seller-locale.js'), next);
  });

  instance.get('/locales/en.json', (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'locales', 'en.json'), next);
  });

  for (const fileName of PUBLIC_ROOT_FILES) {
    instance.get(`/${fileName}`, (req, res, next) => {
      sendStaticFile(res, path.join(__dirname, fileName), next);
    });
  }

  for (const dirName of PUBLIC_PAGE_DIRS) {
    // Serve canonical hardened code.html for both /<dir>/code.html and legacy /<dir>/index.html paths
    instance.get([`/${dirName}/code.html`, `/${dirName}/index.html`], (req, res, next) => {
      if (PRIVATE_PAGE_DIRS.has(dirName)) {
        res.set('X-Robots-Tag', 'noindex, nofollow');
      } else if (CANONICAL_DIR_ROUTES[dirName]) {
        setCanonicalLink(req, res, CANONICAL_DIR_ROUTES[dirName]);
      }
      if (dirName === 'product_info_page' || dirName === 'seller_profile' || dirName === 'listing_page') {
        void sendSeoPage(req, res, next, {
          kind: dirName === 'seller_profile' ? 'seller' : dirName === 'listing_page' ? 'listing-collection' : 'product',
          filePath: path.join(__dirname, dirName, 'code.html')
        });
        return;
      }
      sendStaticFile(res, path.join(__dirname, dirName, 'code.html'), next);
    });
  }

  // Block direct access to internal backend, configuration, migration SQL, and test files
  instance.use((req, res, next) => {
    const reqPath = req.path || '';
    if (
      reqPath === '/server.js' ||
      reqPath === '/stateless-media.js' ||
      reqPath === '/error-monitoring.js' ||
      reqPath === '/rate-limit-store.js' ||
      reqPath === '/src/lib/supabase-server.js' ||
      reqPath === '/src/lib/seo-meta.js' ||
      reqPath === '/src/lib/order-proof-tokens.js' ||
      reqPath === '/src/lib/gemini-handwritten-server.js' ||
      reqPath === '/src/lib/gemini-batch-photos-server.js' ||
      reqPath === '/src/lib/gemini-photo-prefill-server.js' ||
      reqPath.startsWith('/supabase/') ||
      reqPath.startsWith('/test/') ||
      reqPath.startsWith('/node_modules/') ||
      reqPath.startsWith('/.') ||
      /\.(json|rules|sql|log|lock|md)$/i.test(reqPath)
    ) {
      res.status(404).end();
      return;
    }
    next();
  });

  // Unknown API or non-GET routes return clean JSON 404 instead of Express default HTML
  instance.use('/api', (req, res) => {
    res.status(404).json({ error: 'المسار المطلوب غير موجود.' });
  });

  // Return proper HTTP 404 HTML page for unknown GET routes (avoids soft-404 indexing penalties)
  instance.get('*', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.status(404).type('html; charset=utf-8').send(renderNotFoundHtml());
  });

  instance.use((req, res) => {
    res.status(404).json({ error: 'المسار المطلوب غير موجود.' });
  });

  // Global error-handling middleware: catches sync/async errors without leaking stack traces
  instance.use(createGlobalErrorHandler({ logger, errorMonitor }));

  return instance;
}

const defaultErrorMonitor = createErrorMonitor({ env: process.env, logger: console });
export const app = createApp({ errorMonitor: defaultErrorMonitor });
const PORT = resolvePort(process.env);
const HOST = '0.0.0.0';

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const server = app.listen(PORT, HOST, () => {
    console.log(`Server running at http://${HOST}:${PORT}`);
  });
  configureServerTimeouts(server);
  registerProcessErrorHandlers({
    processObj: process,
    server,
    logger: console,
    errorMonitor: defaultErrorMonitor
  });
}

export default app;
