import type { OgCard } from "./card";
import { OG_SUBJECT_STYLES } from "./subjects";

const HOME_TTL_SECONDS = 7 * 24 * 60 * 60;
/** A card built while an image or provider call failed is replaced quickly, not kept for hours. */
export const INCOMPLETE_TTL_SECONDS = 60;
const BROWSER_MAX_AGE_SECONDS = 300;

/** How long the server and shared caches may reuse this rendered card. */
export function cardTtlSeconds(card: OgCard): number {
  if (card.kind === "home") return HOME_TTL_SECONDS;
  if (!card.complete) return INCOMPLETE_TTL_SECONDS;
  return OG_SUBJECT_STYLES[card.subject].ttlSeconds;
}

/**
 * Response headers for an image with `remainingSeconds` of life left in our cache. Browsers keep it
 * for at most five minutes, shared caches (Cloudflare) for exactly the time left, so no layer
 * outlives the server cache and an incomplete card is never pinned downstream.
 */
export function ogCacheControl(remainingSeconds: number): {
  cacheControl: string;
  cdnCacheControl: string;
} {
  const remaining = Math.max(1, Math.floor(remainingSeconds));
  const browser = Math.min(BROWSER_MAX_AGE_SECONDS, remaining);
  return {
    cacheControl: `public, max-age=${browser}, s-maxage=${remaining}`,
    cdnCacheControl: `public, max-age=${remaining}`,
  };
}
