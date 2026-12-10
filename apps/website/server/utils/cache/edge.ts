import { getSqliteCache } from "./sqlite-store";

/**
 * Cache options for an outbound provider `fetch`, read by `createEdgeCachingFetch` (the production
 * server wraps `globalThis.fetch` with it). Only 2xx text answers to GET requests are kept for
 * `ttlSeconds`; other requests and statuses pass straight through. Outside the production server,
 * and for a zero lifetime, the option does nothing.
 *
 * This is the first persistence layer for raw provider responses: it is local to the server,
 * best-effort, and cannot be purged by key. Use the key-value cache only for small derived results
 * that are costly to rebuild.
 */
export type EdgeCacheInit = { providerCacheTtl?: number };

export function edgeCache(ttlSeconds: number): EdgeCacheInit {
  if (ttlSeconds <= 0) return {};
  return { providerCacheTtl: ttlSeconds };
}

/** The server's HTTP-style cache, or null outside the production server (development, tests). */
function httpCache() {
  return getSqliteCache()?.http ?? null;
}

/**
 * Caching for provider POST queries (IGDB), which `edgeCache()` does not cover. Stores answers
 * under a synthetic GET key built from the caller's `identity` (never include credentials).
 * Best-effort; a no-op where the cache does not exist (dev, tests). Only 2xx responses are stored.
 */
export async function fetchWithEdgePostCache(
  identity: string,
  ttlSeconds: number,
  send: () => Promise<Response>,
): Promise<Response> {
  const cache = httpCache();
  if (!cache || ttlSeconds <= 0) return send();

  const key = new Request(`https://edge-cache.invalid/${encodeURIComponent(identity)}`);
  try {
    const hit = await cache.match(key);
    if (hit) return hit;
  } catch {
    // A cache read failure behaves like a miss.
  }

  const response = await send();
  if (response.ok) {
    try {
      const stored = new Response(response.clone().body, response);
      stored.headers.set("Cache-Control", `public, max-age=${ttlSeconds}`);
      await cache.put(key, stored);
    } catch {
      // Not caching is always safe.
    }
  }
  return response;
}

const STALE_HOST = "https://stale.edge-cache.invalid/";

/**
 * Keeps a long-lived copy of a provider payload so a later provider failure (429, 5xx, timeout)
 * can be answered with slightly old data instead of an error. Best-effort like the rest of this
 * file; a no-op without the cache.
 */
export async function rememberStale(
  identity: string,
  body: string,
  ttlSeconds: number,
): Promise<void> {
  const cache = httpCache();
  if (!cache || ttlSeconds <= 0) return;
  try {
    await cache.put(
      new Request(STALE_HOST + encodeURIComponent(identity)),
      new Response(body, {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `public, max-age=${ttlSeconds}`,
        },
      }),
    );
  } catch {
    // Not keeping a stale copy is always safe.
  }
}

/** The copy stored by `rememberStale`, or null. */
export async function recallStale(identity: string): Promise<Response | null> {
  const cache = httpCache();
  if (!cache) return null;
  try {
    return (await cache.match(new Request(STALE_HOST + encodeURIComponent(identity)))) ?? null;
  } catch {
    return null;
  }
}
