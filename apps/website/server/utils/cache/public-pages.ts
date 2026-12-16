import { APP_LOCALES } from "@app/shared-logic";
import type { PublicDetailData } from "../../../shared/public-detail-data";
import { hasSupabaseAuthCookie } from "../auth-session";

const LOCALE_PREFIXES = new Set(APP_LOCALES.map((locale) => `/${locale.code}`));

// Pages whose server-rendered HTML is identical for every visitor. Per-user UI
// (admin links, avatar, theme) is applied on the client after hydration.
// "/" is cacheable because the server never redirects it by Accept-Language
// or cookie; LanguageBanner only suggests a language on the client.
const PROVIDER_PUBLIC_PAGES = new Set(["/movies", "/series"]);
const PUBLIC_CATALOG_PAGES = new Set([
  "/games",
  "/audiobooks",
  "/podcasts",
  "/advertisements",
  "/toys",
]);
const PUBLIC_DETAIL_PAGE =
  /^\/(?:(movie|show|voice-actor|actor|game|audiobook|podcast|advertisement|toy|studio)\/\d+|show\/\d+\/(season)\/\d+(?:\/(episode)\/\d+)?)$/;

function stripLocalePrefix(pathname: string): string {
  const [, first = ""] = pathname.split("/");
  const prefix = `/${first}`;
  if (!LOCALE_PREFIXES.has(prefix)) return pathname;
  return pathname.slice(prefix.length) || "/";
}

function normalizePublicPagePath(pathname: string): string {
  return stripLocalePrefix(pathname.replace(/\/+$/, "") || "/");
}

export function getPublicDetailKind(pathname: string): keyof PublicDetailData | undefined {
  const match = PUBLIC_DETAIL_PAGE.exec(normalizePublicPagePath(pathname));
  if (!match) return undefined;
  const [, kind, season, episode] = match;
  if (episode) return "episode";
  if (season) return "season";
  if (kind === "voice-actor") return "voiceActor";
  if (kind === "actor" || kind === "studio") return kind;
  return "media";
}

export function isPublicCacheablePage(pathname: string): boolean {
  const path = normalizePublicPagePath(pathname);
  return (
    PROVIDER_PUBLIC_PAGES.has(path) ||
    PUBLIC_CATALOG_PAGES.has(path) ||
    path === "/" ||
    path === "/voice-actors" ||
    path === "/studios" ||
    PUBLIC_DETAIL_PAGE.test(path)
  );
}

export interface PublicPageRequest {
  method: string;
  pathname: string;
  status: number;
  cookieHeader: string | undefined;
  authorizationHeader: string | undefined;
  supabaseCookiePrefix: string | undefined;
}

export function isAnonymousCacheRequest(
  request: Pick<PublicPageRequest, "cookieHeader" | "authorizationHeader" | "supabaseCookiePrefix">,
): boolean {
  return (
    !request.authorizationHeader &&
    !hasSupabaseAuthCookie(request.cookieHeader, request.supabaseCookiePrefix)
  );
}

/**
 * A response may be shared across visitors only for successful anonymous GETs
 * of allow-listed pages. Signed-in requests never populate the shared cache.
 */
export function shouldCachePublicPage(request: PublicPageRequest): boolean {
  return (
    request.method === "GET" &&
    request.status === 200 &&
    isAnonymousCacheRequest(request) &&
    isPublicCacheablePage(request.pathname)
  );
}
