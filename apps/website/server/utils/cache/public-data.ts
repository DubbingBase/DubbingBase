import { createCacheNamespace } from "./index";
import { hashCacheValue } from "./constants";
import { getSqliteCache } from "./sqlite-store";
import { useCache } from "../index";

/** Keep popular public Supabase projections reusable between CDN misses. */
const PUBLIC_DATA_TTL = 60 * 60;
const MAX_PUBLIC_DATA_BYTES = 128 * 1024;
/**
 * A second copy outlives the hourly entry so a Supabase outage or throttling can still be served
 * from the last good value instead of failing the render.
 */
const STALE_PUBLIC_DATA_TTL = 3 * 24 * 60 * 60;

export function cachePublicData<Args extends unknown[], Value>(
  name: string,
  load: (...args: Args) => Promise<Value>,
  shouldStore: (value: Value) => boolean = () => true,
): (...args: Args) => Promise<Value> {
  const namespace = createCacheNamespace<Value>();
  return (...args) => {
    if (process.env.E2E_TEST === "true" || !getSqliteCache()) return load(...args);
    const identity = hashCacheValue(JSON.stringify(args));
    const cache = useCache();
    const staleKey = `public-data-stale-v1:${name}:${identity}`;
    const isStorable = (value: Value): boolean =>
      shouldStore(value) && Buffer.byteLength(JSON.stringify(value)) <= MAX_PUBLIC_DATA_BYTES;
    let servedStale = false;
    return cache.getOrFetch(
      namespace,
      `public-data-ttl-v1:${name}:${identity}`,
      async () => {
        try {
          const value = await load(...args);
          if (isStorable(value)) await cache.set(staleKey, value, STALE_PUBLIC_DATA_TTL);
          return value;
        } catch (error) {
          const stale = await cache.read<Value>(staleKey);
          if (stale === null) throw error;
          console.warn(
            `[PublicData] ${name}: source failed, serving the last stored value.`,
            error,
          );
          servedStale = true;
          return stale;
        }
      },
      {
        cachePolicy: "persistent",
        ttl: PUBLIC_DATA_TTL,
        // A fallback value must not restart the hour, so the next request retries the source.
        shouldStore: (value) => !servedStale && isStorable(value),
      },
    );
  };
}
