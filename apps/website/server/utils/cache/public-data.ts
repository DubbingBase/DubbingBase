import { createCacheNamespace } from "./index";
import { hashCacheValue } from "./constants";
import { getSqliteCache } from "./sqlite-store";
import { useCache } from "../index";

/** Keep popular public Supabase projections reusable between CDN misses. */
const PUBLIC_DATA_TTL = 60 * 60;
const MAX_PUBLIC_DATA_BYTES = 128 * 1024;

export function cachePublicData<Args extends unknown[], Value>(
  name: string,
  load: (...args: Args) => Promise<Value>,
  shouldStore: (value: Value) => boolean = () => true,
): (...args: Args) => Promise<Value> {
  const namespace = createCacheNamespace<Value>();
  return (...args) => {
    if (process.env.E2E_TEST === "true" || !getSqliteCache()) return load(...args);
    const identity = hashCacheValue(JSON.stringify(args));
    return useCache().getOrFetch(
      namespace,
      `public-data-ttl-v1:${name}:${identity}`,
      () => load(...args),
      {
        cachePolicy: "persistent",
        ttl: PUBLIC_DATA_TTL,
        shouldStore: (value) =>
          shouldStore(value) && Buffer.byteLength(JSON.stringify(value)) <= MAX_PUBLIC_DATA_BYTES,
      },
    );
  };
}
