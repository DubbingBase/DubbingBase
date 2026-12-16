import { SimpleKeyValidator } from "./constants";

interface CacheInFlightRequest<T> {
  cachePolicy: CachePolicy;
  promise: Promise<T>;
}

/** A stable, typed scope for sharing in-flight requests without type casts. */
export class CacheNamespace<T> {
  private readonly requests = new Map<string, Map<CachePolicy, CacheInFlightRequest<T>>>();

  get(key: string, cachePolicy: CachePolicy): CacheInFlightRequest<T> | undefined {
    return this.requests.get(key)?.get(cachePolicy);
  }

  set(key: string, request: CacheInFlightRequest<T>): void {
    const requests = this.requests.get(key) ?? new Map<CachePolicy, CacheInFlightRequest<T>>();
    requests.set(request.cachePolicy, request);
    this.requests.set(key, requests);
  }

  delete(key: string, request: CacheInFlightRequest<T>): void {
    const requests = this.requests.get(key);
    if (requests?.get(request.cachePolicy) !== request) return;
    requests.delete(request.cachePolicy);
    if (!requests.size) this.requests.delete(key);
  }
}

export function createCacheNamespace<T>(): CacheNamespace<T> {
  return new CacheNamespace<T>();
}

/** Named cache lifetimes, in seconds. */
export const CACHE_TTL = {
  STABLE: 7 * 24 * 60 * 60,
} as const;

export type CachePolicy = "persistent" | "read-only" | "none";
export type CacheTTLPreset = keyof typeof CACHE_TTL | number;
export type GetOrFetchOptions =
  | {
      /** Persistent cache writes always have an explicit lifetime. */
      cachePolicy: "persistent";
      ttl: CacheTTLPreset;
    }
  | {
      /** Read-only policies cannot carry an irrelevant TTL. */
      cachePolicy: "read-only";
      ttl?: never;
    }
  | {
      /** Bypasses cache reads and writes while still coalescing in-flight work. */
      cachePolicy: "none";
      ttl?: never;
    };

export interface CacheKv {
  get<T>(key: string, options: { type: "json" }): Promise<T | null>;
  put(key: string, value: string, options: { expirationTtl: number }): Promise<void>;
  delete?(key: string): Promise<void>;
}

function ttlSeconds(ttl: CacheTTLPreset): number {
  return typeof ttl === "number" ? Math.max(60, ttl) : CACHE_TTL[ttl];
}

/** Key-value cache backed by the server's SQLite store. */
export class SimpleCache {
  private get enabled(): boolean {
    return !(
      import.meta.dev ||
      (typeof process !== "undefined" && process.env.NODE_ENV === "development")
    );
  }

  constructor(private readonly kvGetter: () => CacheKv | null) {}

  private async get<T>(key: string): Promise<T | null> {
    if (!this.enabled) return null;
    try {
      const kv = this.kvGetter();
      if (kv) {
        const cached = await kv.get<T>(SimpleKeyValidator.sanitizeKey(key), {
          type: "json",
        });
        if (cached !== null && cached !== undefined) return cached;
      }
    } catch {
      // A cache read failure behaves like a miss.
    }
    return null;
  }

  /** Persists a fetched value using the selected expiration lifetime. */
  async set<T>(key: string, data: T, ttl: CacheTTLPreset): Promise<boolean> {
    if (!this.enabled) return false;
    try {
      const kv = this.kvGetter();
      if (kv) {
        const safeKey = SimpleKeyValidator.sanitizeKey(key);
        const expirationTtl = ttlSeconds(ttl);
        await kv.put(safeKey, JSON.stringify(data), {
          expirationTtl,
        });
        return true;
      }
    } catch (kvErr) {
      console.warn("[SimpleCache] put error:", kvErr);
    }
    return false;
  }

  /**
   * Reads a stored value without fetching on a miss, for callers that decide themselves whether a
   * stored value is fresh enough (stale-while-revalidate).
   */
  read<T>(key: string): Promise<T | null> {
    return this.get<T>(SimpleKeyValidator.sanitizeKey(key));
  }

  async del(key: string): Promise<boolean> {
    if (!this.enabled) return true;
    try {
      const kv = this.kvGetter();
      if (kv?.delete) {
        await kv.delete(SimpleKeyValidator.sanitizeKey(key));
      }
      return true;
    } catch {
      return false;
    }
  }

  /** Returns cached data or fetches it upstream according to one policy. */
  getOrFetch<T>(
    namespace: CacheNamespace<T>,
    key: string,
    fetcher: () => Promise<T>,
    options: GetOrFetchOptions & { shouldStore?: (value: T) => boolean },
  ): Promise<T> {
    const safeKey = SimpleKeyValidator.sanitizeKey(key);
    const { cachePolicy } = options;
    const existingRequest = namespace.get(safeKey, cachePolicy);
    if (existingRequest) return existingRequest.promise;

    const promise = Promise.resolve().then(async () => {
      const cached = cachePolicy === "none" ? null : await this.get<T>(safeKey);
      if (cached !== null) return cached;

      const value = await fetcher();
      if (
        options.cachePolicy === "persistent" &&
        value !== null &&
        value !== undefined &&
        (options.shouldStore?.(value) ?? true)
      ) {
        await this.set(safeKey, value, options.ttl);
      }
      return value;
    });
    const request = { cachePolicy, promise };
    namespace.set(safeKey, request);
    void promise.then(
      () => namespace.delete(safeKey, request),
      () => namespace.delete(safeKey, request),
    );
    return promise;
  }
}
