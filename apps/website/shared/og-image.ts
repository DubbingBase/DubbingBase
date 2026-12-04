/** Bump when the card design changes: it keys the server caches and the URLs pages advertise. */
export const OG_TEMPLATE_VERSION = 1;
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

export type OgImageRef =
  | { type: "home" }
  | { type: "voice-actor"; id: number }
  | { type: "actor"; id: number }
  | { type: "movie"; id: number }
  | { type: "show"; id: number }
  | { type: "game"; id: number }
  | { type: "season"; id: number; season: number }
  | { type: "episode"; id: number; season: number; episode: number };

export interface OgImageMetadata {
  url: string;
  /** True for a generated card, false for the page's own fallback picture. */
  generated: boolean;
  width: number;
  height: number;
  twitterCard: "summary" | "summary_large_image";
}

/** `true`/`"true"` from runtime config (environment variables arrive as strings). */
export function isOgImagesEnabled(value: unknown): boolean {
  return value === true || String(value).toLowerCase() === "true";
}

function isPositiveInteger(value: number, minimum: number): boolean {
  return Number.isSafeInteger(value) && value >= minimum;
}

function isValidRef(ref: OgImageRef): boolean {
  switch (ref.type) {
    case "home":
      return true;
    case "season":
      return isPositiveInteger(ref.id, 1) && isPositiveInteger(ref.season, 0);
    case "episode":
      return (
        isPositiveInteger(ref.id, 1) &&
        isPositiveInteger(ref.season, 0) &&
        isPositiveInteger(ref.episode, 1)
      );
    default:
      return isPositiveInteger(ref.id, 1);
  }
}

/** The server route that renders the card, e.g. `/og/movie/603.png?lang=fr&v=1`. */
export function buildOgImagePath(ref: OgImageRef, locale: string): string {
  const segments: Array<string | number> = [ref.type];
  if (ref.type !== "home") segments.push(ref.id);
  if (ref.type === "season" || ref.type === "episode") segments.push(ref.season);
  if (ref.type === "episode") segments.push(ref.episode);
  const query = new URLSearchParams({ lang: locale, v: String(OG_TEMPLATE_VERSION) });
  return `/og/${segments.join("/")}.png?${query.toString()}`;
}

/**
 * The image a page advertises when shared. With generated cards off (the Cloudflare Worker, which
 * has no renderer) or an unusable id it is the page's own `fallback` picture, so a link never
 * previews a broken image.
 */
export function getOgImageMetadata(options: {
  enabled: boolean;
  ref: OgImageRef;
  locale: string;
  siteUrl: string;
  fallback: {
    url: string;
    width?: number;
    height?: number;
    twitterCard?: OgImageMetadata["twitterCard"];
  };
}): OgImageMetadata {
  const { enabled, ref, locale, siteUrl, fallback } = options;
  if (!enabled || !isValidRef(ref)) {
    return {
      url: fallback.url,
      generated: false,
      width: fallback.width ?? OG_IMAGE_WIDTH,
      height: fallback.height ?? OG_IMAGE_HEIGHT,
      twitterCard: fallback.twitterCard ?? "summary_large_image",
    };
  }
  return {
    url: new URL(buildOgImagePath(ref, locale), siteUrl).href,
    generated: true,
    width: OG_IMAGE_WIDTH,
    height: OG_IMAGE_HEIGHT,
    twitterCard: "summary_large_image",
  };
}
