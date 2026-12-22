// Shared timeout, AbortController fetch, and bounded concurrency pool utilities.
// Zero external dependencies so this module works identically in Node.js and browser ESM.

export const DEFAULT_TIMEOUTS = Object.freeze({
  serverRequestMs: 15_000,
  serverHeadersMs: 15_000,
  serverKeepAliveMs: 10_000,
  fetchMs: 10_000,
  swNavigateMs: 8_000,
  swAssetMs: 6_000,
  dbReadMs: 12_000,
  dbWriteMs: 15_000,
  dbBatchWriteMs: 25_000,
  mediaUploadMs: 20_000,
  authMs: 15_000
});

export const DEFAULT_CONNECTION_LIMITS = Object.freeze({
  serverMaxConnections: 256,
  maxConcurrentDbRequests: 8,
  maxListingsQueryLimit: 500,
  maxOrdersQueryLimit: 500
});

export function createTimeoutError(operationName = 'network-request', timeoutMs = DEFAULT_TIMEOUTS.fetchMs) {
  const seconds = Math.max(1, Math.round(timeoutMs / 1000));
  const err = new Error(
    `انتهت مهلة الاتصال (${seconds} ثانية) أثناء تنفيذ العملية. تحقق من اتصال الإنترنت وحاول مرة أخرى.`
  );
  err.code = 'network/timeout';
  err.isTimeout = true;
  err.operation = operationName;
  err.timeoutMs = timeoutMs;
  return err;
}

/**
 * Races an async operation against an explicit timeout and always clears the timer.
 */
export async function withTimeout(
  promiseOrFn,
  timeoutMs = DEFAULT_TIMEOUTS.dbReadMs,
  operationName = 'operation'
) {
  const effectiveTimeout = Number(timeoutMs);
  if (!Number.isFinite(effectiveTimeout) || effectiveTimeout <= 0) {
    return typeof promiseOrFn === 'function' ? await promiseOrFn() : await promiseOrFn;
  }

  let timerId = null;
  let timedOut = false;

  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      timedOut = true;
      reject(createTimeoutError(operationName, effectiveTimeout));
    }, effectiveTimeout);
  });

  try {
    const workPromise = Promise.resolve().then(() => (
      typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn
    ));
    // Prevent unhandled rejection if the underlying promise rejects after timeout already won
    workPromise.catch(() => {});
    return await Promise.race([workPromise, timeoutPromise]);
  } catch (error) {
    if (timedOut) {
      throw error;
    }
    throw error;
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

/**
 * Performs a fetch() call with an explicit AbortController timeout so slow or
 * hung HTTP services cannot stall the client or server indefinitely.
 */
export async function fetchWithTimeout(
  resource,
  options = {},
  fetchImpl = globalThis.fetch
) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is not available in this runtime.');
  }

  const {
    timeoutMs = DEFAULT_TIMEOUTS.fetchMs,
    signal: externalSignal,
    ...fetchOptions
  } = options || {};

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const effectiveTimeout = Number(timeoutMs);
  let timerId = null;
  if (Number.isFinite(effectiveTimeout) && effectiveTimeout > 0) {
    timerId = setTimeout(() => {
      timedOut = true;
      controller.abort(createTimeoutError('http-fetch', effectiveTimeout));
    }, effectiveTimeout);
  }

  try {
    return await fetchImpl(resource, {
      ...fetchOptions,
      signal: controller.signal
    });
  } catch (error) {
    if (timedOut) {
      throw createTimeoutError('http-fetch', effectiveTimeout);
    }
    throw error;
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Lightweight FIFO concurrency pool to cap in-flight database/network operations
 * and prevent connection or socket saturation during burst traffic.
 */
export function createConcurrencyLimiter(maxConcurrent = DEFAULT_CONNECTION_LIMITS.maxConcurrentDbRequests) {
  const limit = Math.max(1, Math.floor(Number(maxConcurrent) || 1));
  let active = 0;
  const queue = [];

  function drain() {
    while (active < limit && queue.length > 0) {
      const next = queue.shift();
      active += 1;
      Promise.resolve()
        .then(() => next.task())
        .then(
          value => {
            active -= 1;
            drain();
            next.resolve(value);
          },
          error => {
            active -= 1;
            drain();
            next.reject(error);
          }
        );
    }
  }

  function run(task) {
    if (typeof task !== 'function') {
      return Promise.reject(new TypeError('Concurrency pool task must be a function.'));
    }
    return new Promise((resolve, reject) => {
      queue.push({ task, resolve, reject });
      drain();
    });
  }

  function getStats() {
    return { active, queued: queue.length, maxConcurrent: limit };
  }

  return { run, getStats };
}
