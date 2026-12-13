import { replayRouteAllowed, safeAnalyticsUrl, safeReferrer } from "./analytics";

const scalarKeys = new Set([
  "distinct_id",
  "$device_id",
  "$session_id",
  "$window_id",
  "$lib",
  "$lib_version",
  "$browser",
  "$browser_version",
  "$os",
  "$os_version",
  "$device_type",
  "$raw_user_agent",
  "$user_agent",
  "$screen_height",
  "$screen_width",
  "$viewport_height",
  "$viewport_width",
  "$process_person_profile",
  "$is_identified",
  "$time",
  "$timezone",
  "$timezone_offset",
  "$prev_pageview_duration",
  "$prev_pageview_max_scroll_percentage",
  "$prev_pageview_last_scroll_percentage",
  "$prev_pageview_id",
  "$pageview_id",
  "$geoip_disable",
  "filter",
  "result_count",
  "entity_type",
  "consent_version",
  "consent_decided_at",
  "replay_consent",
]);

const customEvents = new Set([
  "search_performed",
  "search_result_selected",
  "movie_viewed",
  "voice_actor_viewed",
  "signup_submitted",
  "content_report_submitted",
  "analytics_consent_granted",
]);

const errorTypes = new Set([
  "Error",
  "TypeError",
  "ReferenceError",
  "SyntaxError",
  "RangeError",
  "URIError",
  "EvalError",
  "AggregateError",
  "DOMException",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

function number(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function scalar(value: unknown): value is string | number | boolean {
  return typeof value === "string" || number(value) || typeof value === "boolean";
}

function cleanFrame(value: unknown, origin: string): Record<string, unknown> | null {
  const frame = record(value);
  if (!frame) return null;
  const filename = frame.filename ?? frame.abs_path;
  if (typeof filename !== "string") return null;
  try {
    const url = new URL(filename, origin);
    // Retain only first-party built JS assets, never arbitrary URLs or inline text.
    if (url.origin !== origin || !/^\/_nuxt\/[A-Za-z0-9._/-]+\.(?:js|mjs)$/.test(url.pathname)) {
      return null;
    }
    const clean: Record<string, unknown> = {
      filename: url.origin + url.pathname,
      in_app: true,
    };
    for (const key of ["lineno", "colno"]) {
      if (number(frame[key])) clean[key] = frame[key];
    }
    return clean;
  } catch {
    return null;
  }
}

function cleanExceptions(value: unknown, origin: string): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 5).flatMap((raw: unknown) => {
    const item = record(raw);
    if (!item) return [];
    const type =
      typeof item.type === "string" && errorTypes.has(item.type) ? item.type : "Error";
    const clean: Record<string, unknown> = { type, value: "Message redacted" };
    const stacktrace = record(item.stacktrace);
    if (Array.isArray(stacktrace?.frames)) {
      clean.stacktrace = {
        frames: stacktrace.frames
          .slice(0, 50)
          .map((frame: unknown) => cleanFrame(frame, origin))
          .filter((frame: Record<string, unknown> | null) => frame !== null),
      };
    }
    const mechanism = record(item.mechanism);
    if (mechanism) {
      clean.mechanism = {
        type: "generic",
        handled: mechanism.handled === true,
        synthetic: mechanism.synthetic === true,
      };
    }
    return [clean];
  });
}

function cleanElements(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).flatMap((raw: unknown) => {
    const element = record(raw);
    if (!element || typeof element.tag_name !== "string" ||
      !/^[a-z][a-z0-9-]{0,40}$/.test(element.tag_name)) return [];
    const clean: Record<string, unknown> = { tag_name: element.tag_name };
    for (const key of ["nth_child", "nth_of_type"]) {
      if (number(element[key])) clean[key] = element[key];
    }
    return [clean];
  });
}

function cleanHeatmaps(value: unknown, origin: string): Record<string, unknown> {
  const data = record(value);
  const clean: Record<string, unknown> = {};
  if (!data) return clean;
  for (const [rawUrl, points] of Object.entries(data)) {
    const url = safeAnalyticsUrl(rawUrl, origin);
    // Do not merge coordinates from different query variants or private pages.
    if (!url || url !== rawUrl || !replayRouteAllowed(new URL(url)) || !Array.isArray(points)) {
      continue;
    }
    const safePoints = points.slice(0, 2000).flatMap((raw: unknown) => {
      const point = record(raw);
      if (!point || !number(point.x) || !number(point.y) ||
        typeof point.type !== "string" ||
        !["click", "rageclick", "mousemove", "scrolldepth", "scroll"].includes(point.type)) return [];
      return [{
        x: point.x,
        y: point.y,
        type: point.type,
        target_fixed: point.target_fixed === true,
      }];
    });
    if (safePoints.length) clean[url] = safePoints;
  }
  return clean;
}

function cleanVitals(source: Record<string, unknown>, clean: Record<string, unknown>): void {
  for (const metric of ["LCP", "CLS", "FCP", "INP"]) {
    const key = "$web_vitals_" + metric;
    const value = source[key + "_value"];
    if (number(value)) clean[key + "_value"] = value;
    const event = record(source[key + "_event"]);
    if (!event || !number(event.value)) continue;
    const data: Record<string, unknown> = { name: metric, value: event.value };
    if (number(event.delta)) data.delta = event.delta;
    if (typeof event.rating === "string" &&
      ["good", "needs-improvement", "poor"].includes(event.rating)) data.rating = event.rating;
    clean[key + "_event"] = data;
  }
}

/**
 * Keep SDK protocol fields and coarse feature-specific metrics, never copy an
 * arbitrary event object or nested DOM/error payload to analytics.
 */
export function cleanAnalyticsProperties(
  name: string,
  source: Record<string, unknown>,
  origin: string,
  interactionAllowed: boolean,
): Record<string, unknown> | null {
  const url = safeAnalyticsUrl(source.$current_url, origin);
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (scalarKeys.has(key) && scalar(value)) clean[key] = value;
  }

  if (url) {
    clean.$current_url = url;
    clean.$pathname = new URL(url).pathname;
    clean.$host = new URL(origin).host;
  }
  const referrer = safeReferrer(source.$referrer, origin);
  if (referrer) {
    clean.$referrer = referrer;
    clean.$referring_domain = new URL(referrer).hostname;
  }
  const initialReferrer = safeReferrer(source.$initial_referrer, origin);
  if (initialReferrer) {
    clean.$initial_referrer = initialReferrer;
    clean.$initial_referring_domain = new URL(initialReferrer).hostname;
  }
  for (const key of ["$session_entry_url", "$initial_current_url", "$prev_pageview_pathname"]) {
    const safe = safeAnalyticsUrl(source[key], origin);
    if (safe) clean[key] = key === "$prev_pageview_pathname" ? new URL(safe).pathname : safe;
  }
  const heatmaps = cleanHeatmaps(source.$heatmap_data, origin);
  if (Object.keys(heatmaps).length > 0) clean.$heatmap_data = heatmaps;

  if (name === "$identify") {
    const anonymousId = source.$anon_distinct_id;
    if (typeof anonymousId === "string" && !anonymousId.startsWith("account:")) {
      clean.$anon_distinct_id = anonymousId;
    }
  } else if (name === "$pageview" || name === "$pageleave") {
    if (!url) return null;
  } else if (name === "$heatmap") {
    if (!Object.keys(heatmaps).length) return null;
  } else if (name === "$autocapture") {
    if (!url || !interactionAllowed || source.$event_type !== "click") return null;
    const elements = cleanElements(source.$elements);
    if (!elements.length) return null;
    clean.$event_type = "click";
    clean.$elements = elements;
  } else if (name === "$exception") {
    if (!url) return null;
    const exceptions = cleanExceptions(source.$exception_list, origin);
    if (!exceptions.length) return null;
    clean.$exception_list = exceptions;
    clean.$exception_level = "error";
  } else if (name === "$web_vitals") {
    if (!url) return null;
    cleanVitals(source, clean);
  } else if (!customEvents.has(name)) {
    return null;
  }

  return clean;
}
