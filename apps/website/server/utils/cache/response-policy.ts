import {
  getRequestHeader,
  getRequestURL,
  getResponseHeader,
  getResponseStatus,
  removeResponseHeader,
  type H3Event,
} from "h3";
import type { PublicDetailData } from "../../../shared/public-detail-data";
import { setNoCacheHeaders, setPublicCacheHeaders } from "./http";
import {
  getPublicDetailKind,
  isAnonymousCacheRequest,
  shouldCachePublicPage,
} from "./public-pages";

export type CacheDecision =
  | "page"
  | "detail-with-dubbing"
  | "detail-without-dubbing"
  | "keep"
  | "no-store";

export interface CacheDecisionInput {
  method: string;
  pathname: string;
  status: number;
  cookieHeader: string | undefined;
  authorizationHeader: string | undefined;
  supabaseCookiePrefix: string | undefined;
  /** `Cache-Control` already set by the handler, if any. */
  existingCacheControl: string | undefined;
  disablePublicPageCache?: boolean;
  publicDetailData?: PublicDetailData;
  isDev: boolean;
}

function getDubbingCount(
  kind: keyof PublicDetailData,
  data?: PublicDetailData,
): number | undefined {
  switch (kind) {
    case "media":
    case "episode": {
      const media = data?.[kind];
      return media?.game_data_status === "degraded" ? undefined : media?.dubbingProjects?.length;
    }
    case "season": {
      const season = data?.season;
      if (!season?.serie || !Array.isArray(season.dubbingProjects)) return undefined;
      return season.dubbingProjects.filter((project) => project.has_voice_actor).length;
    }
    case "actor":
      return data?.actor?.degraded ? undefined : data?.actor?.voiceRoles.length;
    case "voiceActor":
      return data?.voiceActor?.workCount;
    case "studio":
      return data?.studio?.degraded ? undefined : data?.studio?.dubbedProjects?.length;
  }
}

/**
 * The single place that decides how a dynamic Nitro response may be cached.
 * Order matters:
 * 1. development, authenticated requests and error responses bypass shared caches;
 * 2. successful detail renders select a profile from confirmed dubbing data;
 * 3. route-specific opt-ins and allow-listed listings keep their policies;
 * 4. everything else is `no-store`.
 */
export function resolveCacheDecision(input: CacheDecisionInput): CacheDecision {
  if (
    input.isDev ||
    input.status >= 400 ||
    input.disablePublicPageCache ||
    !isAnonymousCacheRequest(input) ||
    (input.method !== "GET" && input.method !== "HEAD")
  )
    return "no-store";
  const detailKind = getPublicDetailKind(input.pathname);
  if (detailKind) {
    if (!shouldCachePublicPage(input)) return "no-store";
    const count = getDubbingCount(detailKind, input.publicDetailData);
    if (count === undefined) return "no-store";
    return count > 0 ? "detail-with-dubbing" : "detail-without-dubbing";
  }
  if (input.existingCacheControl?.trimStart().startsWith("public")) return "keep";
  if (shouldCachePublicPage(input)) return "page";
  return "no-store";
}

/**
 * Runs at the start of every request so handlers that send their own response
 * (redirects, streams) are still `no-store` by default. Handlers opt in later
 * with `setPublicCacheHeaders`.
 */
export function applyDefaultCachePolicy(event: H3Event): void {
  setNoCacheHeaders(event);
}

export function applyCachePolicy(
  event: H3Event,
  options: { supabaseCookiePrefix?: string; isDev?: boolean } = {},
): void {
  // Responses already sent by the handler (e.g. redirects) keep the default.
  if (event.node.res.headersSent) return;

  const existing = getResponseHeader(event, "cache-control");
  const pathname = getRequestURL(event).pathname;
  const status = getResponseStatus(event);
  const decision = resolveCacheDecision({
    method: event.method,
    pathname,
    status,
    cookieHeader: getRequestHeader(event, "cookie"),
    authorizationHeader: getRequestHeader(event, "authorization"),
    supabaseCookiePrefix: options.supabaseCookiePrefix,
    existingCacheControl: typeof existing === "string" ? existing : undefined,
    disablePublicPageCache: event.context.disablePublicPageCache === true,
    publicDetailData: event.context.publicDetailData,
    isDev: options.isDev ?? import.meta.dev,
  });

  if (decision === "no-store") {
    setNoCacheHeaders(event);
  } else if (decision !== "keep") {
    // Cloudflare does not cache responses that set cookies.
    removeResponseHeader(event, "set-cookie");
    setPublicCacheHeaders(event, decision);
  }
}
