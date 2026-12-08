import { getRedisClient } from "./client.ts";

interface LocalEntry {
  value: string;
  expiresAt: number;
}

const localCache = new Map<string, LocalEntry>();
const MAX_LOCAL_ENTRIES = 500;

let cacheHits = 0;
let cacheMisses = 0;

export async function cacheGet<T>(key: string): Promise<T | null> {
  const redis = getRedisClient();
  if (redis) {
    try {
      const raw = await redis.get(key);
      if (raw !== null) {
        cacheHits++;
        return JSON.parse(raw) as T;
      }
    } catch {
      // fall through to local
    }
  }

  const entry = localCache.get(key);
  if (!entry) {
    cacheMisses++;
    return null;
  }
  if (Date.now() > entry.expiresAt) {
    localCache.delete(key);
    cacheMisses++;
    return null;
  }
  cacheHits++;
  return JSON.parse(entry.value) as T;
}

export async function cacheSet(key: string, value: unknown, ttlSeconds = 300): Promise<void> {
  const serialized = JSON.stringify(value);
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.set(key, serialized, "EX", ttlSeconds);
    } catch {
      // ignore redis error
    }
  }

  if (localCache.size >= MAX_LOCAL_ENTRIES) {
    const firstKey = localCache.keys().next().value;
    if (firstKey) localCache.delete(firstKey);
  }
  localCache.set(key, {
    value: serialized,
    expiresAt: Date.now() + ttlSeconds * 1000,
  });
}

export function getCacheStats(): {
  backend: "redis+local" | "local_memory";
  entries: number;
  hits: number;
  misses: number;
  hitRatePct: number;
} {
  const total = cacheHits + cacheMisses;
  return {
    backend: getRedisClient() ? "redis+local" : "local_memory",
    entries: localCache.size,
    hits: cacheHits,
    misses: cacheMisses,
    hitRatePct: total > 0 ? Math.round((cacheHits / total) * 1000) / 10 : 0,
  };
}
