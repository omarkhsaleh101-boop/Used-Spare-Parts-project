const DEFAULT_REDIS_TIMEOUT_MS = 2_000;

export function resolveUpstashRateLimitConfig(env = process.env) {
  const rawUrl = typeof env.UPSTASH_REDIS_REST_URL === 'string' ? env.UPSTASH_REDIS_REST_URL.trim() : '';
  const token = typeof env.UPSTASH_REDIS_REST_TOKEN === 'string' ? env.UPSTASH_REDIS_REST_TOKEN.trim() : '';
  if (!rawUrl || !token) return null;

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') {
    return null;
  }

  return {
    restUrl: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`,
    restToken: token
  };
}

export function createUpstashRateLimitStore({
  restUrl,
  restToken,
  prefix = 'souq:rl:',
  windowMs = 60_000,
  timeoutMs = DEFAULT_REDIS_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  logger = console
} = {}) {
  const baseUrl = String(restUrl || '').replace(/\/+$/, '');
  const token = String(restToken || '').trim();
  let effectiveWindowMs = Math.max(1_000, Number(windowMs) || 60_000);
  const keyPrefix = String(prefix || 'souq:rl:');

  if (!baseUrl.startsWith('https://') || !token) {
    throw new Error('Upstash rate-limit store requires an https:// UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.');
  }

  async function runPipeline(commands) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Upstash Redis request timed out')), timeoutMs);
    timer.unref?.();
    try {
      const response = await fetchImpl(`${baseUrl}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(commands),
        signal: controller.signal
      });
      if (!response.ok) {
        throw new Error(`Upstash Redis HTTP ${response.status}`);
      }
      const payload = await response.json();
      if (!Array.isArray(payload)) {
        throw new Error('Unexpected Upstash pipeline response shape');
      }
      return payload;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    localKeys: false,
    prefix: keyPrefix,

    init(options = {}) {
      if (Number.isFinite(Number(options.windowMs)) && Number(options.windowMs) > 0) {
        effectiveWindowMs = Number(options.windowMs);
      }
    },

    async increment(key) {
      const redisKey = `${keyPrefix}${String(key)}`;
      const now = Date.now();
      try {
        const results = await runPipeline([
          ['INCR', redisKey],
          ['PTTL', redisKey]
        ]);
        const totalHits = Number(results[0]?.result);
        let pttl = Number(results[1]?.result);

        if (!Number.isFinite(totalHits) || totalHits <= 0) {
          return { totalHits: 1, resetTime: new Date(now + effectiveWindowMs) };
        }

        if (totalHits === 1 || !Number.isFinite(pttl) || pttl < 0) {
          pttl = effectiveWindowMs;
          await runPipeline([['PEXPIRE', redisKey, String(effectiveWindowMs)]]);
        }

        return {
          totalHits,
          resetTime: new Date(now + Math.max(0, pttl))
        };
      } catch (err) {
        // Fail open so a transient Redis outage never takes down the marketplace
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: 'rate_limit_store_error',
          operation: 'increment',
          message: err instanceof Error ? err.message : String(err)
        }));
        return {
          totalHits: 1,
          resetTime: new Date(now + effectiveWindowMs)
        };
      }
    },

    async decrement(key) {
      const redisKey = `${keyPrefix}${String(key)}`;
      try {
        await runPipeline([['DECR', redisKey]]);
      } catch (err) {
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: 'rate_limit_store_error',
          operation: 'decrement',
          message: err instanceof Error ? err.message : String(err)
        }));
      }
    },

    async resetKey(key) {
      const redisKey = `${keyPrefix}${String(key)}`;
      try {
        await runPipeline([['DEL', redisKey]]);
      } catch (err) {
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: 'rate_limit_store_error',
          operation: 'resetKey',
          message: err instanceof Error ? err.message : String(err)
        }));
      }
    }
  };
}
