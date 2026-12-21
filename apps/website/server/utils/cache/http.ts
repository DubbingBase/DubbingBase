import { removeResponseHeader, setHeader, type H3Event } from "h3";

/** Cloudflare may answer from a stale copy for this long when the origin returns a 5xx. */
const EDGE_STALE_IF_ERROR = 604800;

export const NO_STORE_CACHE_CONTROL = "no-store, no-cache, must-revalidate";

const CACHE_PROFILES = {
  discovery: {
    browser: "max-age=60, stale-while-revalidate=3600",
    edgeMaxAge: 600,
    edgeStaleWhileRevalidate: 3600,
  },
  page: {
    browser: "max-age=0, must-revalidate",
    edgeMaxAge: 604800,
    edgeStaleWhileRevalidate: 86400,
  },
  "detail-with-dubbing": {
    browser: "max-age=300",
    edgeMaxAge: 86400,
    edgeStaleWhileRevalidate: 2592000,
  },
  "detail-without-dubbing": {
    browser: "max-age=300",
    edgeMaxAge: 3600,
    edgeStaleWhileRevalidate: 2592000,
  },
  "detail-json": {
    browser: "max-age=0, must-revalidate",
    edgeMaxAge: 3600,
    edgeStaleWhileRevalidate: 86400,
  },
  // Portraits change rarely, so successful responses can use longer HTTP caching.
  "character-images": {
    browser: "max-age=86400, stale-while-revalidate=604800",
    edgeMaxAge: 604800,
    edgeStaleWhileRevalidate: 2592000,
  },
  // Give responses with empty rosters a shorter HTTP cache lifetime.
  "character-images-negative": {
    browser: "max-age=3600, stale-while-revalidate=3600",
    edgeMaxAge: 86400,
    edgeStaleWhileRevalidate: 3600,
  },
  sitemap: {
    browser: "max-age=3600, stale-while-revalidate=86400",
    edgeMaxAge: 86400,
    edgeStaleWhileRevalidate: 86400,
  },
};

type CacheProfile = keyof typeof CACHE_PROFILES;

/**
 * Every public profile carries its edge lifetime in `s-maxage`: the Worker's own
 * Cloudflare cache is driven by `Cache-Control` and does not read
 * `Cloudflare-CDN-Cache-Control`, so without `s-maxage` detail pages would only be
 * kept for the short browser `max-age`. The Cloudflare header below still carries
 * the stale-while-revalidate and stale-if-error windows for the CDN.
 */
export function getPublicCacheControl(profile: CacheProfile): string {
  const policy = CACHE_PROFILES[profile];
  return `public, ${policy.browser}, s-maxage=${policy.edgeMaxAge}`;
}

export function getCloudflareCacheControl(profile: CacheProfile): string {
  const { edgeMaxAge, edgeStaleWhileRevalidate } = CACHE_PROFILES[profile];
  return `public, max-age=${edgeMaxAge}, stale-while-revalidate=${edgeStaleWhileRevalidate}, stale-if-error=${EDGE_STALE_IF_ERROR}`;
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
