import {
  createError,
  defineEventHandler,
  getRequestHeader,
  getRouterParam,
  removeResponseHeader,
  setHeader,
  setResponseStatus,
} from "h3";
import { getOrRenderOgImage } from "../og/cache";
import type { OgCard } from "../og/card";
import { cardTtlSeconds, ogCacheControl } from "../og/policy";
import { loadOgCard } from "../og/cards";
import { OgBusyError, renderOgPng, type OgTimings } from "../og/render";
import { resolveOgLocale } from "../og/strings";
import { ogTargetKey, parseOgPath } from "../og/target";
import { OG_TEMPLATE_VERSION } from "../../shared/og-image";
import { buildOgTemplate } from "../og/templates";
import { asString } from "../utils/narrow";

function hasPhotos(card: OgCard): boolean {
  return (
    card.kind === "entity" &&
    (card.image !== null || card.backdrop !== null || card.strip.length > 0)
  );
}

const FALLBACK_IMAGE = "/android-chrome-512x512.png";

/**
 * `GET /og/<type>/<id>.png?lang=fr`: the 1200x630 preview shown when a page is shared.
 * Only the Node build registers it (see nuxt.config.ts); the Worker keeps the static icon.
 * The renderer lives in `server/og`, not `server/utils`: Nitro auto-imports every export of
 * `utils`, which would pull the native rasterizer into the Worker bundle and break its build.
 */
export default defineEventHandler(async (event) => {
  const target = parseOgPath(getRouterParam(event, "_") ?? "");
  if (!target) throw createError({ statusCode: 404, statusMessage: "Unknown preview image" });

  const locale = resolveOgLocale(asString(getQuery(event).lang));
  const key = `og:v${OG_TEMPLATE_VERSION}:${ogTargetKey(target)}:${locale}`;

  // Filled only when this request rendered the card; a cached image has nothing to report.
  const timings: OgTimings = {};
  let image;
  try {
    image = await getOrRenderOgImage(key, async () => {
      const started = performance.now();
      const card = await loadOgCard(target, locale);
      timings.load = Math.round(performance.now() - started);
      if (!card) return null;
      return {
        png: await renderOgPng(buildOgTemplate(card), {
          locale,
          timings,
          photos: hasPhotos(card),
        }),
        ttlSeconds: cardTtlSeconds(card),
      };
    });
  } catch (error) {
    if (error instanceof OgBusyError) {
      setHeader(event, "Retry-After", 5);
      throw createError({ statusCode: 503, statusMessage: "Preview renderer is busy" });
    }
    // A provider, database or renderer failure must not leave a shared link without a preview:
    // send the site icon for a few minutes and try again afterwards.
    console.error(`[OG] ${key} failed:`, error);
    removeResponseHeader(event, "Pragma");
    removeResponseHeader(event, "Expires");
    setHeader(event, "Cache-Control", "public, max-age=300");
    setHeader(event, "Location", FALLBACK_IMAGE);
    setResponseStatus(event, 302);
    return "";
  }
  if (!image) throw createError({ statusCode: 404, statusMessage: "Nothing to preview" });

  // The headers follow the time the image has left in our cache, so a card that was rendered
  // while a provider was failing is never held by browsers or the CDN for longer than we hold it.
  const { cacheControl, cdnCacheControl } = ogCacheControl((image.expiresAt - Date.now()) / 1000);
  removeResponseHeader(event, "Pragma");
  removeResponseHeader(event, "Expires");
  setHeader(event, "Cache-Control", cacheControl);
  setHeader(event, "Cloudflare-CDN-Cache-Control", cdnCacheControl);
  setHeader(event, "Content-Type", "image/png");
  setHeader(event, "ETag", image.etag);
  setHeader(event, "Content-Disposition", "inline");
  if (Object.keys(timings).length > 0) {
    // `load` is the database and provider lookups plus image downloads; the rest is rendering.
    setHeader(
      event,
      "Server-Timing",
      Object.entries(timings)
        .map(([stage, duration]) => `${stage};dur=${duration}`)
        .join(", "),
    );
  }
  if (getRequestHeader(event, "if-none-match") === image.etag) {
    setResponseStatus(event, 304);
    return "";
  }
  return image.png;
});
