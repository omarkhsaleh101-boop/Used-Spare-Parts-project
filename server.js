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
} from './src/shared/lib/limits-and-guards.js';
import { sanitizeImageUrl } from './src/shared/lib/html-utils.js';
import { DEFAULT_CONNECTION_LIMITS, DEFAULT_TIMEOUTS } from './src/shared/lib/network-guards.js';
import {
  ALLOWED_DIAGRAM_FILES,
  PUBLIC_PAGE_DIRS,
  PUBLIC_ROOT_FILES,
  SRC_CLIENT_MODULES,
  resolveCacheControl
} from './src/shared/server/static-assets.js';
export { resolveCacheControl };
import {
  createAccountDeleteRouter,
  createAdminAuthRouter
} from './src/features/auth/server/admin-auth.routes.js';
import { createDemoCheckoutRouter } from './src/features/orders/server/demo-checkout.routes.js';
import { createRatingsRouter } from './src/features/orders/server/ratings.routes.js';
import { createProofRouter } from './src/features/orders/server/proof.routes.js';
import {
  createAdminPlatformSettingsRouter,
  createAdminOperationsRouter,
  createAdminTeamRouter,
  createAdminReviewsRouter,
  createAdminShippingOrdersRouter
} from './src/features/admin/server/admin.routes.js';
import {
  createSellerWarrantyRouter,
  createPublicSellersRouter,
  createSellerRoiStatsRouter
} from './src/features/seller/server/sellers.routes.js';
import { createAdminListingsRouter } from './src/features/listings/server/listings.routes.js';
import {
  createOrderRequestsAndLeadsRouter,
  createSellerOrdersRouter
} from './src/features/orders/server/orders.routes.js';
import {
  buildPublicMediaConfig,
  buildSafeObjectKey,
  buildSafeOrderProofObjectKey,
  createS3PresignedPutUrl,
  resolveMediaStorageConfig,
  verifySupabaseAccessToken
} from './src/shared/server/stateless-media.js';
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
} from './src/shared/server/supabase-server.js';
import { buildCustomRequestPayload } from './src/features/orders/custom-requests.js';
import { createErrorMonitor } from './src/shared/server/error-monitoring.js';
import { createUpstashRateLimitStore, resolveUpstashRateLimitConfig } from './src/shared/server/rate-limit-store.js';
import { ADMIN_MAX_BULK_ITEMS, validateAdminListingDraft } from './src/features/admin/admin-helpers.js';
import {
  computeModerationHints,
  isPendingSeller,
  planListingTransition,
  planSellerTransition,
  validateModerationDecision
} from './src/features/admin/moderation-queue.js';
import { isValidPartPlaceholderSlug, renderPartPlaceholderSvg } from './src/shared/server/part-placeholder-svgs.js';
import {
  MAX_MODERATION_NOTE_LENGTH,
  computeRatingSummary,
  filterPublicSellerReviews,
  isOrderEligibleForRating,
  validateCustomerReviewText,
  validateRatingScore,
  validateSellerToBuyerRatingPayload
} from './src/features/orders/ratings.js';
import { deriveSellerVehiclesFromListings } from './src/features/seller/seller-specialties.js';
import {
  LEGACY_CATEGORY_TO_CANONICAL,
  PRODUCT_CATEGORIES,
  isConsumablePart,
  isListingEngineCCSensitive
} from './src/shared/lib/product-categories.js';
import {
  DEFAULT_WARRANTY_DAYS,
  formatWarrantyLabel,
  normalizeCategoryWarrantyMap,
  normalizeSellerWarrantyPolicy,
  normalizeWarrantyDays,
  resolveSellerWarrantyDaysForCategory,
  validateWarrantyDays
} from './src/features/listings/warranty-policy.js';
import { parsePartCondition } from './src/features/listings/part-condition.js';
import {
  buildSellerImportTemplateWorkbook,
  parseImportWorkbookBuffer
} from './src/features/seller/server/import-workbook.js';
import {
  ALLOWED_SCAN_MIME_TYPES,
  MAX_SCAN_IMAGE_BYTES,
  SCAN_MODES,
  postProcessInventoryScanResult,
  postProcessSalesOrderScanResult
} from './src/features/seller/handwritten-sheet-scanner.js';
import { scanHandwrittenSheetWithGemini } from './src/features/seller/server/gemini-handwritten-server.js';
import { validateBatchPhotoImages } from './src/features/seller/server/gemini-batch-photos-server.js';
import { analyzePartPhoto } from './src/features/seller/server/gemini-photo-prefill-server.js';
import { normalizePhotoResponseMinutes } from './src/features/seller/photo-response-badge.js';
import {
  buildSellerGeocodeQueries,
  GMP_ATTRIBUTION_ID,
  GMP_GEOCODE_CACHE_MAX_ENTRIES,
  GMP_GEOCODE_CACHE_TTL_MS,
  parseGoogleGeocodeResponse
} from './src/features/seller/seller-location-map.js';
import { generateOrderNumber } from './src/features/orders/order-number.js';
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
} from './src/features/orders/order-leads-shipping.js';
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
} from './src/features/orders/order-visual-proof.js';
import {
  PROOF_TOKEN_PURPOSES,
  signOrderCapabilityToken,
  verifyOrderCapabilityToken
} from './src/features/orders/server/order-proof-tokens.js';
import { normalizeEngineCC } from './src/data/engineDisplacements.js';
import { isTradeAccount, resolveListingPrice, summarizeListingViews } from './src/features/seller/workshop-trade.js';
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
} from './src/shared/server/seo-meta.js';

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

  instance.use(createAccountDeleteRouter({
    env,
    logger,
    asyncHandler,
    isAllowedRequestOrigin,
    verifyIdToken,
    getAdminClient
  }));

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

  instance.use(createAdminAuthRouter({
    env,
    logger,
    asyncHandler,
    authLimiter,
    ADMIN_EMAIL_REGEX,
    isAllowedRequestOrigin,
    resolveSiteOrigin,
    getAdminClient,
    isAuthorizedAdminEmail,
    sendAdminOtp,
    authenticateAdminRequest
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

  instance.use(createAdminPlatformSettingsRouter({
    logger,
    asyncHandler,
    authenticateAdminRequest,
    requireConfiguredAdminClient,
    sanitizePlatformTrendingChips,
    isMissingTrendingVisibilityColumnError,
    normalizePlatformSettingsPayload,
    writeAdminAuditLog
  }));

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

  instance.use(createAdminOperationsRouter({
    env,
    logger,
    asyncHandler,
    ADMIN_UUID_REGEX,
    authenticateAdminRequest,
    requireConfiguredAdminClient,
    writeAdminAuditLog,
    isMissingAssignmentColumnError,
    loadFallbackCustomRequestAssignments,
    hydrateCustomRequestWithFallback,
    resolveSellerPhoneFromAuth,
    resolveSiteOrigin,
    resolveWhatsAppRecipientDigits,
    dispatchSellerWhatsAppIfConfigured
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

  instance.use(createSellerWarrantyRouter({
    logger,
    asyncHandler,
    authenticateSellerApiRequest,
    writeAdminAuditLog
  }));

  instance.use(createAdminTeamRouter({
    logger,
    asyncHandler,
    ADMIN_EMAIL_REGEX,
    authenticateAdminRequest,
    requireConfiguredAdminClient,
    writeAdminAuditLog
  }));

  instance.use(createAdminListingsRouter({
    logger,
    asyncHandler,
    ADMIN_UUID_REGEX,
    authenticateAdminRequest,
    requireConfiguredAdminClient,
    writeAdminAuditLog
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

  const demoCheckoutEnabled = String(env.PROTOTYPE_CHECKOUT_ENABLED || '').toLowerCase() === 'true';
  const demoPackageSizes = new Set(['small', 'medium', 'large']);
  const demoPaymentMethods = new Set(['instapay', 'vodafone_cash', 'etisalat_cash', 'orange_cash', 'we_pay', 'meeza', 'visa', 'mastercard', 'apple_pay', 'fawry', 'valu', 'sympl', 'bank_installments']);

  instance.use(createRatingsRouter({
    env,
    logger,
    asyncHandler,
    ADMIN_UUID_REGEX,
    authenticateMarketplaceUser,
    getAdminClient,
    demoCheckoutEnabled,
    loadManualCheckoutSummaries,
    insertSellerRatingRecord,
    insertBuyerRatingRecord,
    loadSellerRatings,
    loadBuyerRatings,
    loadActiveSellerProfiles,
    loadPhotoResponseMinutes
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

  instance.use(createPublicSellersRouter({
    env,
    logger,
    asyncHandler,
    ADMIN_UUID_REGEX,
    getAdminClient,
    geocodeFetcher,
    loadActiveSellerProfiles,
    loadSellerRatings,
    loadDirectoryPhotoResponseMinutes,
    loadPhotoResponseMinutes,
    mapPublicSellerProfile,
    mapPublicSellerListing
  }));

  instance.use(createAdminReviewsRouter({
    logger,
    asyncHandler,
    ADMIN_UUID_REGEX,
    authenticateAdminRequest,
    requireConfiguredAdminClient,
    loadSellerRatings,
    updateSellerRatingModerationRecord,
    writeAdminAuditLog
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

  instance.use(createOrderRequestsAndLeadsRouter({
    env,
    logger,
    asyncHandler,
    isAllowedRequestOrigin,
    getAdminClient,
    tryAuthenticateOptionalUser,
    authenticateAdminRequest,
    requireConfiguredAdminClient,
    orderIdempotencyCache,
    ORDER_IDEMPOTENCY_TTL_MS,
    resolveSellerPhoneFromAuth,
    isDirectCheckoutListing,
    isMissingVisualProofColumnsError,
    isMissingOrderShippingSchemaError,
    resolveDirectCheckoutPackageSize,
    normalizeOrderForApi,
    buildSellerQuoteLinkBundle,
    dispatchSellerWhatsAppIfConfigured,
    fallbackShippingOverridesMemory,
    fallbackGuestOrdersMemory,
    fallbackSellerLeadsMemory,
    FALLBACK_ORDER_SHIPPING_TARGET,
    FALLBACK_GUEST_ORDER_TARGET,
    FALLBACK_SELLER_LEAD_TARGET,
    writeAdminAuditLog,
    claimGuestOrdersForVerifiedBuyer,
    hydrateFallbackOrderStore,
    loadBuyerOrderEnrichmentMap,
    demoCheckoutEnabled,
    loadManualCheckoutSummaries
  }));

  instance.use(createSellerRoiStatsRouter({
    logger,
    asyncHandler,
    authenticateAdminRequest,
    requireConfiguredAdminClient,
    hydrateFallbackOrderStore,
    normalizeOrderForApi,
    isMissingOrderShippingSchemaError,
    hydrateFallbackSellerLeads,
    loadManualCheckoutSummaries,
    loadDirectCheckoutOrderMap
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

  function demoCheckoutQuoteState({ order, quantity, unitPricePiasters, product, shipping, packageSize, destination }) {
    const safeQuantity = Math.max(1, Number(quantity) || 1);
    const safeUnit = Number.isSafeInteger(unitPricePiasters) && unitPricePiasters > 0 ? unitPricePiasters : null;
    const safeProduct = Number.isSafeInteger(product) && product > 0 ? product : null;
    const safeShipping = Number.isSafeInteger(shipping) && shipping >= 0 ? shipping : null;
    return {
      quantity: safeQuantity,
      unitPricePiasters: safeUnit,
      governorate: destination?.id || null,
      governorateLabel: destination?.ar || String(order?.governorate || '').trim() || null,
      packageSize: packageSize || null,
      productPiasters: safeProduct,
      shippingPiasters: safeShipping,
      shippingRateMissing: Boolean(packageSize && destination && safeShipping === null)
    };
  }

  function demoCheckoutFallbackState(order) {
    const quantity = Math.max(1, Number(order?.quantity) || 1);
    const unitPricePiasters = Number(order?.listingPrice || 0) > 0 ? Math.round(Number(order.listingPrice) * 100) : null;
    const product = Number(order?.listingPrice || 0) > 0 ? Math.round(Number(order.listingPrice) * quantity * 100) : null;
    const destination = resolveGovernorate(order?.governorate);
    return {
      enabled: true,
      packageSize: null,
      ...demoCheckoutQuoteState({ order, quantity, unitPricePiasters, product, shipping: null, packageSize: null, destination })
    };
  }

  async function demoCheckoutState(adminClient, order) {
    if (!demoCheckoutEnabled) return null;
    if (!adminClient || !order?.id) return demoCheckoutFallbackState(order);
    try {
      const { data: demo, error: demoErr } = await adminClient
        .from('demo_checkout_orders')
        .select('*')
        .eq('order_id', order.id)
        .maybeSingle();
      if (demoErr) {
        if (demoErr.code === '42P01' || demoErr.code === 'PGRST202' || demoErr.code === '42883') {
          return demoCheckoutFallbackState(order);
        }
        throw demoErr;
      }
      if (!demo || !demo.package_size) {
        return {
          ...demoCheckoutFallbackState(order),
          packageSize: demo?.package_size || null
        };
      }

      const destination = resolveGovernorate(order.governorate);
      const quantity = Math.max(1, Number(order.quantity) || 1);
      const unitPricePiasters = Number(order.listingPrice || 0) > 0 ? Math.round(Number(order.listingPrice) * 100) : null;

      let shipping = null;
      if (demo.paid_at != null) {
        shipping = Number.isSafeInteger(demo.shipping_piasters) ? demo.shipping_piasters : null;
      } else if (destination) {
        const { data: rate, error: rateErr } = await adminClient
          .from('demo_shipping_rates')
          .select('amount_piasters')
          .eq('governorate', destination.id)
          .eq('package_size', demo.package_size)
          .maybeSingle();
        if (!rateErr && rate && Number.isSafeInteger(rate.amount_piasters)) {
          shipping = rate.amount_piasters;
        }
      }

      const product = demo.paid_at != null
        ? (Number.isSafeInteger(demo.product_piasters) ? demo.product_piasters : null)
        : (Number(order.listingPrice || 0) > 0 ? Math.round(Number(order.listingPrice) * quantity * 100) : null);

      const quote = demoCheckoutQuoteState({
        order,
        quantity,
        unitPricePiasters,
        product,
        shipping,
        packageSize: demo.package_size,
        destination
      });

      return {
        ...quote,
        enabled: true,
        packageSize: demo.package_size,
        paymentMethod: demo.payment_method || null,
        paidAt: demo.paid_at || null,
        shipmentStartedAt: demo.shipment_started_at || null,
        trackingNumber: demo.shipment_started_at ? (demo.tracking_number || null) : null,
        trackingStatus: demo.shipment_started_at ? 'in_transit' : null
      };
    } catch (err) {
      logger?.warn?.(`Failed to load prototype checkout state: ${err?.message || err}`);
      return demoCheckoutFallbackState(order);
    }
  }

  async function loadManualCheckoutSummaries(adminClient, orderIds) {
    const result = new Map();
    if (!demoCheckoutEnabled || !adminClient || !Array.isArray(orderIds) || orderIds.length === 0) {
      return result;
    }
    const uniqueIds = [...new Set(orderIds.filter(Boolean))];
    try {
      for (let i = 0; i < uniqueIds.length; i += 100) {
        const chunk = uniqueIds.slice(i, i + 100);
        const { data, error } = await adminClient
          .from('demo_checkout_orders')
          .select('order_id, paid_at, shipment_started_at')
          .in('order_id', chunk);
        if (error) {
          if (error.code === '42P01' || error.code === 'PGRST202' || error.code === '42883') {
            return new Map();
          }
          throw error;
        }
        for (const row of data || []) {
          if (row?.order_id) {
            result.set(row.order_id, {
              enabled: true,
              paidAt: row.paid_at || null,
              shipmentStartedAt: row.shipment_started_at || null
            });
          }
        }
      }
      return result;
    } catch (err) {
      logger?.warn?.(`Failed to load manual checkout summaries: ${err?.message || err}`);
      return new Map();
    }
  }

  instance.use(createDemoCheckoutRouter({
    env,
    asyncHandler,
    isAllowedRequestOrigin,
    authenticateAdminRequest,
    requireConfiguredAdminClient,
    getAdminClient,
    resolveBuyerProofAuth,
    findOrderWithVisualContext,
    normalizeOrderForApi,
    demoCheckoutEnabled,
    demoPackageSizes,
    demoPaymentMethods,
    demoRpcError,
    demoCheckoutState
  }));

  instance.use(createSellerOrdersRouter({
    env,
    logger,
    asyncHandler,
    isAllowedRequestOrigin,
    authenticateAdminRequest,
    requireConfiguredAdminClient,
    resolveSellerPhoneFromAuth,
    isMissingOrderShippingSchemaError,
    writeAdminAuditLog,
    normalizeOrderForApi,
    fallbackGuestOrdersMemory,
    fallbackShippingOverridesMemory,
    FALLBACK_GUEST_ORDER_TARGET,
    FALLBACK_ORDER_SHIPPING_TARGET,
    findOrderWithVisualContext,
    rotateCaptureTokenVersion,
    effectiveCaptureTokenVersion,
    resolveSiteOrigin,
    buildSellerQuoteLinkBundle,
    demoCheckoutEnabled,
    demoCheckoutState,
    mediaStorageConfig,
    persistOrderVisualProofUpdate,
    buildOrderProofSafePayload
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

    const cleanOrderId = String(orderIdParam || '').trim();
    const claims = await tryAuthenticateOptionalUser(req);
    if (!claims?.uid || !isValidUuid(cleanOrderId)) {
      return { ok: false, status: 401, error: 'مطلوب رابط معاينة صالح أو تسجيل الدخول بحساب المشتري.' };
    }
    return { ok: true, mode: 'buyer_auth', orderId: cleanOrderId, buyerUid: claims.uid };
  }

  instance.use(createProofRouter({
    env,
    logger,
    asyncHandler,
    listingWriteLimiter,
    sellerPresignQuota,
    mediaStorageConfig,
    isAllowedRequestOrigin,
    resolveSiteOrigin,
    getAdminClient,
    authenticateAdminRequest,
    requireConfiguredAdminClient,
    resolveBuyerProofAuth,
    findOrderWithVisualContext,
    captureTokenMatchesOrder,
    effectiveCaptureTokenVersion,
    captureMediaPolicy,
    loadOrderPaymentState,
    normalizeOrderForApi,
    buildOrderProofSafePayload,
    persistOrderVisualProofUpdate,
    demoCheckoutEnabled,
    demoCheckoutState,
    demoRpcError
  }));

  instance.use(createAdminShippingOrdersRouter({
    logger,
    asyncHandler,
    authenticateAdminRequest,
    requireConfiguredAdminClient,
    hydrateFallbackOrderStore,
    normalizeOrderForApi,
    isMissingOrderShippingSchemaError,
    fallbackShippingOverridesMemory,
    fallbackGuestOrdersMemory,
    FALLBACK_ORDER_SHIPPING_TARGET,
    writeAdminAuditLog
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

  for (const mod of SRC_CLIENT_MODULES) {
    instance.get(mod.route, (req, res, next) => {
      sendStaticFile(res, path.join(__dirname, ...mod.pathSegments), next);
    });
  }

  instance.get('/downloads/parts-onboarding-categories.docx', (req, res, next) => {
    const filePath = path.join(__dirname, 'public', 'downloads', 'parts-onboarding-categories.docx');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', 'attachment; filename="parts-onboarding-categories.docx"');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(filePath, (err) => {
      if (err) next(err);
    });
  });

  instance.get('/diagrams/:filename', (req, res, next) => {
    const filename = String(req.params.filename || '').trim();
    if (!ALLOWED_DIAGRAM_FILES.has(filename)) {
      res.status(404).type('text/plain').send('Not Found');
      return;
    }
    sendStaticFile(res, path.join(__dirname, 'public', 'diagrams', filename), next);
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

  instance.get('/vendor/supabase.js', (req, res, next) => {
    res.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    sendStaticFile(res, path.join(__dirname, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js'), next);
  });

  instance.get(['/seller-locale.js', '/login/seller-locale.js'], (req, res, next) => {
    sendStaticFile(res, path.join(__dirname, 'src', 'shared', 'lib', 'seller-locale.js'), next);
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
      (reqPath.startsWith('/src/') && /(?:^|\/)server(?:\/|$)/.test(reqPath)) ||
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
