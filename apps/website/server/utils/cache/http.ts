import { removeResponseHeader, setHeader, type H3Event } from "h3";

export type CacheProfile =
  | "discovery"
  | "page"
  | "detail-json"
  | "character-images"
  | "character-images-negative"
  | "static"
  | "sitemap"
  | "og-image";

export const NO_STORE_CACHE_CONTROL = "no-store, no-cache, must-revalidate";

const PUBLIC_CACHE_CONTROL: Record<CacheProfile, string> = {
  discovery: "public, max-age=60, stale-while-revalidate=3600",
  page: "public, max-age=60, stale-while-revalidate=300",
  "detail-json": "public, max-age=0, must-revalidate",
  // Portraits change rarely, so successful responses can use longer HTTP caching.
  "character-images": "public, max-age=86400, stale-while-revalidate=604800",
  // Give responses with empty rosters a shorter HTTP cache lifetime.
  "character-images-negative": "public, max-age=3600, stale-while-revalidate=3600",
  static: "public, max-age=86400, stale-while-revalidate=2592000",
  sitemap: "public, max-age=3600, stale-while-revalidate=86400",
  // Rendered images change with the record, not per visit; crawlers and browsers may keep them.
  "og-image": "public, max-age=3600, stale-while-revalidate=86400",
};

const CLOUDFLARE_CACHE_CONTROL: Record<CacheProfile, string> = {
  discovery: "public, max-age=600, stale-while-revalidate=3600",
  page: "public, max-age=21600, stale-while-revalidate=86400",
  "detail-json": "public, max-age=3600, stale-while-revalidate=86400",
  "character-images": "public, max-age=604800, stale-while-revalidate=2592000",
  "character-images-negative": "public, max-age=86400, stale-while-revalidate=3600",
  static: "public, max-age=604800, stale-while-revalidate=2592000",
  sitemap: "public, max-age=86400, stale-while-revalidate=86400",
  "og-image": "public, max-age=86400, stale-while-revalidate=604800",
};

function readMaxAge(cacheControl: string): number {
  return Number(/(?:^|[\s,])max-age=(\d+)/.exec(cacheControl)?.[1] ?? 0);
}

/**
 * `Cache-Control` as sent to browsers and to the Worker's own Cloudflare cache
 * (`[cache] enabled` in wrangler.toml). That cache is driven by `Cache-Control`
 * and does not read `Cloudflare-CDN-Cache-Control`, so without `s-maxage` it
 * would keep a page only for the short browser `max-age`. `s-maxage` gives
 * shared caches the longer edge lifetime while browsers keep the short one.
 */
export function getPublicCacheControl(profile: CacheProfile): string {
  const browser = PUBLIC_CACHE_CONTROL[profile];
  const edgeMaxAge = readMaxAge(CLOUDFLARE_CACHE_CONTROL[profile]);
  return edgeMaxAge > readMaxAge(browser) ? `${browser}, s-maxage=${edgeMaxAge}` : browser;
}

export function getCloudflareCacheControl(profile: CacheProfile): string {
  return CLOUDFLARE_CACHE_CONTROL[profile];
}

export function setNoCacheHeaders(event: H3Event): void {
  removeResponseHeader(event, "Cloudflare-CDN-Cache-Control");
  setHeader(event, "Cache-Control", NO_STORE_CACHE_CONTROL);
  setHeader(event, "Pragma", "no-cache");
  setHeader(event, "Expires", "0");
}

/**
 * Sets standardized public cache headers on the H3 event.
 */
export function setPublicCacheHeaders(event: H3Event, profile: CacheProfile): void {
  if (import.meta.dev || process.env.NODE_ENV === "development") {
    setNoCacheHeaders(event);
    return;
  }

  removeResponseHeader(event, "Pragma");
  removeResponseHeader(event, "Expires");
  setHeader(event, "Cache-Control", getPublicCacheControl(profile));
  setHeader(event, "Cloudflare-CDN-Cache-Control", getCloudflareCacheControl(profile));
}
