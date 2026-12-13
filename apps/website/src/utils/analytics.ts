type AnalyticsEvent =
  | { name: "search_performed"; properties: { filter: string; result_count: number } }
  | { name: "search_result_selected"; properties: { entity_type: string } }
  | { name: "movie_viewed" }
  | { name: "voice_actor_viewed" }
  | { name: "signup_submitted" }
  | { name: "content_report_submitted" };

type AnalyticsCapture = (event: AnalyticsEvent) => void;

let capture: AnalyticsCapture | undefined;

export function setAnalyticsCapture(handler: AnalyticsCapture | undefined): void {
  capture = handler;
}

export function trackAnalytics(event: AnalyticsEvent): void {
  if (!import.meta.client) return;
  try {
    capture?.(event);
  } catch {
    // Analytics must not affect the product interaction.
  }
}

// Only known public routes and public entity IDs are sent. Query strings and
// fragments may contain search terms, redirect URLs or credentials.
const publicPages = new Set([
  "/",
  "/movies",
  "/series",
  "/games",
  "/audiobooks",
  "/podcasts",
  "/advertisements",
  "/toys",
  "/voice-actors",
  "/studios",
  "/search",
  "/about",
  "/contribute",
  "/guidelines",
  "/privacy",
  "/terms",
  "/legal",
  "/terms-api",
]);
const detailPage =
  /^\/(?:movie|show|actor|voice-actor|game|studio|audiobook|podcast|advertisement|toy|characters)\/(?:\d+|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i;
const episodePage = /^\/show\/\d+\/season\/\d+(?:\/episode\/\d+)?$/;

export function publicAnalyticsPath(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  const unlocalized = path.replace(/^\/(?:en|fr|es|ja)(?=\/|$)/, "") || "/";
  return publicPages.has(unlocalized) || detailPage.test(unlocalized) || episodePage.test(unlocalized)
    ? path
    : null;
}

export function safeAnalyticsUrl(value: unknown, origin: string): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin) return undefined;
    const path = publicAnalyticsPath(url.pathname);
    return path ? url.origin + path : undefined;
  } catch {
    return undefined;
  }
}

export function safeReferrer(value: unknown, origin: string): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    return url.origin === origin ? safeAnalyticsUrl(value, origin) : url.origin;
  } catch {
    return undefined;
  }
}

export function replayRouteAllowed(url: URL): boolean {
  const path = url.pathname.replace(/^\/(?:en|fr|es|ja)(?=\/|$)/, "") || "/";
  return (
    !url.search &&
    !url.hash &&
    (path === "/" || detailPage.test(path) || episodePage.test(path) ||
      ["/movies", "/series", "/games", "/voice-actors", "/studios"].includes(path))
  );
}
