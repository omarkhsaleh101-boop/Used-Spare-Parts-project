// Lightweight client-side TTL cache (in-memory + optional Web Storage) and in-flight deduplication
// Designed for early-stage MVP usage without external caching infrastructure.

const DEFAULT_MAX_STORAGE_BYTES = 1_500_000;

function getDefaultSessionStorage() {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function extractVehicleOptions(listings) {
  if (!Array.isArray(listings)) return [];
  const seen = new Set();
  const options = [];
  for (const item of listings) {
    const make = String(item?.make ?? '').trim();
    const model = String(item?.model ?? '').trim();
    const year = String(item?.year ?? '').trim();
    if (!make && !model && !year) continue;
    const dedupeKey = `${make.toLowerCase()}|${model.toLowerCase()}|${year.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    options.push({ make, model, year });
  }
  return options;
}

export function createTimedCache({
  prefix = 'souq_cache_',
  defaultTtlMs = 60_000,
  maxStorageBytes = DEFAULT_MAX_STORAGE_BYTES,
  maxMemoryEntries = 200,
  storage = undefined,
  now = () => Date.now()
} = {}) {
  const memory = new Map();
  const resolveStorage = () => (storage === undefined ? getDefaultSessionStorage() : storage);

  function fullKey(key) {
    return `${prefix}${key}`;
  }

  function setMemoryBounded(key, entry, currentTime) {
    if (memory.has(key)) {
      memory.delete(key);
    } else if (memory.size >= maxMemoryEntries) {
      for (const [k, existing] of memory) {
        if (currentTime >= existing.expiresAt) memory.delete(k);
      }
      while (memory.size >= maxMemoryEntries) {
        const oldestKey = memory.keys().next().value;
        if (oldestKey === undefined) break;
        memory.delete(oldestKey);
      }
    }
    memory.set(key, entry);
  }

  function get(key) {
    const currentTime = now();
    const memEntry = memory.get(key);
    if (memEntry) {
      if (currentTime < memEntry.expiresAt) {
        memory.delete(key);
        memory.set(key, memEntry);
        return memEntry.value;
      }
      memory.delete(key);
    }

    const store = resolveStorage();
    if (!store) return null;
    try {
      const raw = store.getItem(fullKey(key));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.expiresAt !== 'number' || currentTime >= parsed.expiresAt) {
        store.removeItem(fullKey(key));
        return null;
      }
      setMemoryBounded(key, { value: parsed.value, expiresAt: parsed.expiresAt }, currentTime);
      return parsed.value;
    } catch {
      return null;
    }
  }

  function set(key, value, ttlMs = defaultTtlMs) {
    const ttl = Math.max(0, Number(ttlMs) || 0);
    if (ttl === 0) {
      remove(key);
      return value;
    }
    const currentTime = now();
    const expiresAt = currentTime + ttl;
    setMemoryBounded(key, { value, expiresAt }, currentTime);

    const store = resolveStorage();
    if (store) {
      try {
        const serialized = JSON.stringify({ value, expiresAt });
        if (serialized.length <= maxStorageBytes) {
          store.setItem(fullKey(key), serialized);
        } else {
          store.removeItem(fullKey(key));
        }
      } catch {
        // Ignore storage quota / private browsing errors; in-memory entry remains valid.
      }
    }
    return value;
  }

  function remove(key) {
    memory.delete(key);
    const store = resolveStorage();
    if (!store) return;
    try {
      store.removeItem(fullKey(key));
    } catch {
      // Ignore storage access errors
    }
  }

  function clearByPrefix(keyPrefix = '') {
    for (const key of [...memory.keys()]) {
      if (!keyPrefix || key.startsWith(keyPrefix)) {
        memory.delete(key);
      }
    }
    const store = resolveStorage();
    if (!store) return;
    try {
      const targetPrefix = fullKey(keyPrefix);
      const toRemove = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k && k.startsWith(targetPrefix)) {
          toRemove.push(k);
        }
      }
      for (const k of toRemove) {
        store.removeItem(k);
      }
    } catch {
      // Ignore storage access errors
    }
  }

  return { get, set, remove, clearByPrefix };
}

const defaultInFlightMap = new Map();

export function dedupeInFlight(inFlightMapOrKey, keyOrLoader, maybeLoader) {
  let inFlightMap = inFlightMapOrKey;
  let key = keyOrLoader;
  let loader = maybeLoader;

  if (typeof inFlightMapOrKey === 'string' && typeof keyOrLoader === 'function') {
    inFlightMap = defaultInFlightMap;
    key = inFlightMapOrKey;
    loader = keyOrLoader;
  }

  const existing = inFlightMap.get(key);
  if (existing) return existing;

  const promise = Promise.resolve()
    .then(loader)
    .finally(() => {
      if (inFlightMap.get(key) === promise) {
        inFlightMap.delete(key);
      }
    });

  inFlightMap.set(key, promise);
  return promise;
}
