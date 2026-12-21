// Lightweight, zero-dependency, non-blocking server error monitoring (Sentry-compatible).
// Captures HTTP 5xx errors, unhandled rejections/exceptions, and client error beacons
// asynchronously in the background so user requests are never slowed down.

import crypto from 'crypto';
import { fetchWithTimeout } from '../../../network-guards.js';

const SENSITIVE_KEY_RE = /(authorization|cookie|set-cookie|token|secret|password|api[-_]?key|credential)/i;
const DEFAULT_MONITOR_TIMEOUT_MS = 3_000;

/**
 * Parses a standard Sentry DSN (https://<publicKey>@<host>/<projectId>)
 * into the Sentry Store API endpoint and X-Sentry-Auth header parameters.
 */
export function parseSentryDsn(dsn) {
  const raw = String(dsn || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const publicKey = parsed.username;
    const pathParts = parsed.pathname.split('/').filter(Boolean);
    const projectId = pathParts.pop();
    if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null;
    const prefix = pathParts.length ? `/${pathParts.join('/')}` : '';
    return {
      endpoint: `${parsed.origin}${prefix}/api/${projectId}/store/`,
      publicKey,
      projectId,
      host: parsed.host
    };
  } catch {
    return null;
  }
}

/**
 * Redacts sensitive keys (tokens, cookies, passwords, secrets) recursively before telemetry dispatch.
 */
export function scrubSensitiveData(value, depth = 0) {
  if (depth > 4 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > 1000 ? `${value.slice(0, 1000)}…` : value;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map(item => scrubSensitiveData(item, depth + 1));
  }
  const clean = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      clean[key] = '[Filtered]';
    } else {
      clean[key] = scrubSensitiveData(val, depth + 1);
    }
  }
  return clean;
}

function buildSentryEventPayload(error, context = {}, { environment, release, serviceName }) {
  const isError = error instanceof Error;
  const type = isError ? (error.name || 'Error') : 'Error';
  const value = isError ? (error.message || 'Unknown error') : String(error || 'Unknown error');
  const stack = isError && typeof error.stack === 'string'
    ? error.stack.slice(0, 4000)
    : (typeof context.stack === 'string' ? context.stack.slice(0, 4000) : '');

  return {
    event_id: crypto.randomBytes(16).toString('hex'),
    timestamp: new Date().toISOString(),
    platform: 'node',
    level: context.level || 'error',
    logger: serviceName,
    environment,
    ...(release ? { release } : {}),
    tags: scrubSensitiveData({
      source: context.source || 'server',
      event: context.event || 'exception',
      ...(context.tags || {})
    }),
    exception: {
      values: [
        {
          type,
          value: value.slice(0, 1000),
          ...(stack ? { stacktrace: { frames: [{ filename: context.path || serviceName, function: stack.split('\n')[1]?.trim() || 'anonymous' }] } } : {})
        }
      ]
    },
    extra: scrubSensitiveData({
      method: context.method,
      path: context.path,
      status: context.status,
      page: context.page,
      stack: stack || undefined,
      ...(context.extra || {})
    })
  };
}

/**
 * Schedules a non-blocking background task without letting rejections crash the process.
 */
export function runNonBlocking(task, { logger = console, label = 'background_task' } = {}) {
  const run = () => {
    Promise.resolve()
      .then(task)
      .catch(err => {
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: `${label}_failed`,
          message: err instanceof Error ? err.message : String(err)
        }));
      });
  };
  if (typeof setImmediate === 'function') {
    setImmediate(run);
  } else {
    queueMicrotask(run);
  }
}

/**
 * Creates a lightweight Sentry-compatible error monitor.
 * When SENTRY_DSN is unset, operates as a safe structured-log no-op.
 * All external network calls run asynchronously via runNonBlocking() with a 3s timeout.
 */
export function createErrorMonitor({
  env = process.env,
  fetchImpl = globalThis.fetch,
  logger = console,
  serviceName = 'souq-alasli',
  timeoutMs = DEFAULT_MONITOR_TIMEOUT_MS
} = {}) {
  const sentry = parseSentryDsn(env.SENTRY_DSN);
  const environment = String(env.SENTRY_ENVIRONMENT || env.NODE_ENV || 'production').trim();
  const release = String(env.SENTRY_RELEASE || '').trim();

  function dispatchAsync(payload) {
    if (!sentry || typeof fetchImpl !== 'function') return false;
    runNonBlocking(async () => {
      const authHeader = `Sentry sentry_version=7, sentry_client=${serviceName}/1.0, sentry_key=${sentry.publicKey}`;
      await fetchWithTimeout(
        sentry.endpoint,
        {
          method: 'POST',
          timeoutMs,
          headers: {
            'Content-Type': 'application/json',
            'X-Sentry-Auth': authHeader
          },
          body: JSON.stringify(payload)
        },
        fetchImpl
      );
    }, { logger, label: 'error_monitor_dispatch' });
    return true;
  }

  return {
    isEnabled() {
      return Boolean(sentry);
    },
    getProvider() {
      return sentry ? 'sentry' : 'console-only';
    },
    captureException(error, context = {}) {
      const payload = buildSentryEventPayload(error, context, { environment, release, serviceName });
      const dispatched = dispatchAsync(payload);
      return { eventId: payload.event_id, dispatched };
    },
    captureMessage(message, context = {}) {
      const payload = buildSentryEventPayload(new Error(String(message || 'Notice')), {
        ...context,
        level: context.level || 'warning'
      }, { environment, release, serviceName });
      const dispatched = dispatchAsync(payload);
      return { eventId: payload.event_id, dispatched };
    }
  };
}
