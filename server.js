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
  MAX_IMAGE_FILE_BYTES,
  MAX_JSON_BODY_SIZE,
  createClientRateLimiter
} from './limits-and-guards.js';
import { DEFAULT_CONNECTION_LIMITS, DEFAULT_TIMEOUTS } from './network-guards.js';
import {
  buildPublicMediaConfig,
  buildSafeObjectKey,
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
import { isValidPartPlaceholderSlug, renderPartPlaceholderSvg } from './src/lib/part-placeholder-svgs.js';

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
  const cleanPath = String(reqPath || '/').split('?')[0];
  if (
    cleanPath === '/sw.js' ||
    cleanPath === '/supabase-client.js' ||
    cleanPath === '/admin-dashboard.js' ||
    cleanPath === '/admin-helpers.js'
  ) {
    return 'no-cache';
  }
  if (/\.(png|svg|jpe?g|webp|ico)$/i.test(cleanPath)) {
    return 'public, max-age=604800, stale-while-revalidate=86400';
  }
  if (
    cleanPath === '/product-categories.js' ||
    cleanPath === '/app.css' ||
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

export function resolveSiteOrigin(req, env = process.env) {
  const configured = typeof env?.APP_URL === 'string' ? env.APP_URL.trim().replace(/\/+$/, '') : '';
  if (/^https?:\/\/[^/\s]+$/i.test(configured)) {
    return configured;
  }
  const host = (req && typeof req.get === 'function' ? req.get('host') : '') || 'localhost:3000';
  const proto = (req && req.protocol) || 'https';
  return `${proto}://${host}`;
}

/**
 * Validates the request Origin header against an explicit ALLOWED_ORIGINS allowlist
 * (when configured) or strictly against req.headers.host / env.APP_URL — never trusting
 * client-spoofable X-Forwarded-Host headers.
 */
export function isAllowedRequestOrigin(req, env = process.env) {
  const originHeader = String(req?.headers?.origin || '').trim();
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
  'seller_product_import'
]);

const CANONICAL_DIR_ROUTES = Object.freeze({
  home_page: '/',
  listing_page: '/listing_page',
  product_info_page: '/product_info_page'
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
  const headers = {
    'Cache-Control': resolveCacheControl(reqPath),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()',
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

    let finished = false;
    const timer = setTimeout(() => {
      if (finished || res.headersSent || res.writableEnded) return;
      finished = true;
      req.timedOut = true;
      if (!controller.signal.aborted) {
        controller.abort(new Error('Request timed out'));
      }
      res.status(504).json({ error: 'انتهت مهلة معالجة الطلب. يرجى المحاولة مرة أخرى.' });
    }, effectiveMs);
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
  'admin-dashboard.js',
  'admin-helpers.js',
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
  'search-bar-enhanced.js',
  'camera-capture.js',
  'product-categories.js',
  'product-detail-helpers.js',
  'custom-requests.js',
  'csv-import.js',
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
  'login',
  'account_access',
  'buyer_account',
  'seller_account',
  'seller_dashboard',
  'seller_product_creation',
  'seller_product_import'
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
  const mediaStorageConfig = resolveMediaStorageConfig(env);
  const publicMediaConfig = buildPublicMediaConfig(env);
  const publicSupabaseConfig = resolvePublicSupabaseEnv(env);

  instance.use((req, res, next) => {
    res.set(staticSecurityHeaders);
    res.set('Cache-Control', resolveCacheControl(req.path));
    next();
  });

  // Cap incoming JSON and form payloads to prevent memory exhaustion
  instance.use(express.json({ limit: jsonBodyLimit }));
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
    ['/login', '/login/*', '/auth/callback', '/auth/callback/*', '/account_access', '/account_access/*', '/buyer_account', '/buyer_account/*', '/seller_account', '/seller_account/*', '/api/auth', '/api/auth/*'],
    authLimiter
  );
  instance.use(
    ['/listing', '/listing/*', '/listing_page', '/listing_page/*', '/parts', '/parts/*', '/product', '/product/*', '/product_info_page', '/product_info_page/*', '/api/search', '/api/search/*'],
    searchLimiter
  );
  instance.use(
    ['/seller_product_creation', '/seller_product_creation/*', '/seller_product_import', '/seller_product_import/*', '/seller/create', '/seller/import', '/api/listings', '/api/listings/*', '/api/media', '/api/media/*'],
    listingWriteLimiter
  );
  instance.use(['/api/monitoring', '/api/monitoring/*'], clientErrorLimiter);
  instance.use(['/api/custom-requests', '/api/custom-requests/*'], customRequestLimiter);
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

  // Public non-secret Supabase client config (URL + publishable key only; NEVER secret key)
  instance.get('/api/config/public', (req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    res.json(publicSupabaseConfig);
  });

  // Public non-secret cloud media configuration (never exposes storage credentials)
  instance.get('/api/media/config', (req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    res.json(publicMediaConfig);
  });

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

  // GET /api/admin/users — lists sellers (with auth ban status & listing counts), buyers (with order counts), and admin team
  instance.get('/api/admin/users', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const fetchAllAdminListings = async () => {
      const probe = adminClient.from('listings').select('id, seller_id, status, is_available, created_at, updated_at');
      if (typeof probe.range !== 'function') {
        return probe.limit(5000);
      }
      const PAGE_SIZE = 1000;
      const MAX_ROWS = 5000;
      const allRows = [];
      for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
        const { data, error } = await adminClient
          .from('listings')
          .select('id, seller_id, status, is_available, created_at, updated_at')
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
    const sellerLastListingActivity = new Map();
    for (const row of listingsRes.data || []) {
      const key = row.seller_id;
      const current = listingCounts.get(key) || { total: 0, active: 0, approved: 0, pending: 0, rejected: 0 };
      current.total += 1;
      const st = String(row.status || 'pending').toLowerCase();
      if (st === 'approved') {
        current.approved += 1;
        if (row.is_available !== false) current.active += 1;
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
        stockedMakes: Array.isArray(row.stocked_makes) ? row.stocked_makes : [],
        stockedModels: (row.stocked_models && typeof row.stocked_models === 'object' && !Array.isArray(row.stocked_models))
          ? row.stocked_models
          : {},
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
        ? 'Seller verified. Verified badge is now active and new listings auto-approve.'
        : 'Seller verification removed.'
    });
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
      .select('id, car_details, status, assigned_seller_id')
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
        .select('id, store_name, seller_name, is_suspended')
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

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      request: updatedRequest,
      assignedSeller: targetSeller
        ? {
            id: targetSeller.id,
            storeName: targetSeller.store_name || '',
            sellerName: targetSeller.seller_name || ''
          }
        : null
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
    const { data: created, error: insertErr } = await adminClient
      .from('listings')
      .insert(rowPayload)
      .select('*')
      .single();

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
      const { data: chunkData, error: chunkErr } = await adminClient
        .from('listings')
        .insert(chunk)
        .select('*');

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

  // SEO crawl directives and XML sitemap
  instance.get('/robots.txt', (req, res) => {
    const origin = resolveSiteOrigin(req, env);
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
      '',
      `Sitemap: ${origin}/sitemap.xml`,
      ''
    ].join('\n'));
  });

  instance.get('/sitemap.xml', (req, res) => {
    const origin = resolveSiteOrigin(req, env);
    const urls = [
      { path: '/', changefreq: 'daily', priority: '1.0' },
      { path: '/listing_page', changefreq: 'hourly', priority: '0.9' },
      { path: '/product_info_page', changefreq: 'daily', priority: '0.8' }
    ];
    const xmlEntries = urls.map(entry =>
      `  <url>\n    <loc>${origin}${entry.path}</loc>\n    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`
    ).join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${xmlEntries}\n</urlset>\n`;
    res.set('Cache-Control', resolveCacheControl('/sitemap.xml'));
    res.status(200).type('application/xml; charset=utf-8').send(xml);
  });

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
    setCanonicalLink(req, res, '/listing_page');
    sendStaticFile(res, path.join(__dirname, 'listing_page', 'code.html'), next);
  });

  instance.get(['/product', '/product/', '/product_info_page', '/product_info_page/'], (req, res, next) => {
    setCanonicalLink(req, res, '/product_info_page');
    sendStaticFile(res, path.join(__dirname, 'product_info_page', 'code.html'), next);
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

  instance.get(['/login', '/login/'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    sendStaticFile(res, path.join(__dirname, 'login', 'code.html'), next);
  });

  instance.get(['/auth/callback', '/auth/callback/'], (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.status(200).type('html; charset=utf-8').send(renderOAuthCallbackHtml());
  });

  instance.get(['/account_access', '/account_access/'], (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    sendStaticFile(res, path.join(__dirname, 'account_access', 'code.html'), next);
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
