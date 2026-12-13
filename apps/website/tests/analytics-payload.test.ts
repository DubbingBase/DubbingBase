import { describe, expect, it } from "vitest";
import { cleanAnalyticsProperties } from "../src/utils/analytics-payload";

const origin = "https://dubbingbase.com";
const page = origin + "/movie/42";

describe("analytics payloads", () => {
  it("preserves bot classification and safe public attribution without query strings", () => {
    const clean = cleanAnalyticsProperties("$pageview", {
      $current_url: page + "?token=secret#private",
      $referrer: "https://example.com/search?q=private",
      $raw_user_agent: "ExampleBot",
      $session_id: "session",
      email: "private@example.com",
    }, origin, true);
    expect(clean).toEqual({
      $current_url: page,
      $pathname: "/movie/42",
      $host: "dubbingbase.com",
      $referrer: "https://example.com",
      $referring_domain: "example.com",
      $raw_user_agent: "ExampleBot",
      $session_id: "session",
    });
    expect(cleanAnalyticsProperties("$pageview", {
      $current_url: origin + "/admin/users",
    }, origin, false)).toBeNull();
  });

  it("keeps clicks on allowed pages but never captures text or form values", () => {
    const source = {
      $current_url: page,
      $event_type: "click",
      $elements: [{
        tag_name: "a",
        nth_child: 1,
        attr__href: "/private?token=secret",
        $el_text: "private",
      }],
      $input_value: "secret",
    };
    const clean = cleanAnalyticsProperties("$autocapture", source, origin, true);
    expect(clean?.$elements).toEqual([{ tag_name: "a", nth_child: 1 }]);
    expect(JSON.stringify(clean)).not.toContain("secret");
    expect(JSON.stringify(clean)).not.toContain("private");
    expect(cleanAnalyticsProperties("$autocapture", source, origin, false)).toBeNull();
    expect(cleanAnalyticsProperties("$autocapture", {
      ...source, $event_type: "change",
    }, origin, true)).toBeNull();
  });

  it("keeps numeric vitals without private attribution data", () => {
    const clean = cleanAnalyticsProperties("$web_vitals", {
      $current_url: page,
      $web_vitals_LCP_value: 1200,
      $web_vitals_LCP_event: {
        name: "LCP",
        value: 1200,
        rating: "good",
        attribution: { element: "secret" },
      },
    }, origin, true);
    expect(clean?.$web_vitals_LCP_value).toBe(1200);
    expect(clean?.$web_vitals_LCP_event).toEqual({ name: "LCP", value: 1200, rating: "good" });
    expect(JSON.stringify(clean)).not.toContain("secret");
  });

  it("redacts exception messages and retains only first-party built asset frames", () => {
    const clean = cleanAnalyticsProperties("$exception", {
      $current_url: page,
      $exception_list: [{
        type: "TypeError",
        value: "private@example.com",
        stacktrace: {
          frames: [
            { filename: origin + "/_nuxt/app.js?token=secret", lineno: 1, colno: 2 },
            { filename: "https://example.com/private.js", lineno: 2 },
          ],
        },
      }],
    }, origin, true);
    expect(clean?.$exception_list).toEqual([{
      type: "TypeError",
      value: "Message redacted",
      stacktrace: { frames: [{ filename: origin + "/_nuxt/app.js", in_app: true, lineno: 1, colno: 2 }] },
    }]);
    expect(JSON.stringify(clean)).not.toContain("secret");
    expect(JSON.stringify(clean)).not.toContain("private");
  });

  it("keeps heatmap coordinates only on eligible clean public URLs", () => {
    const point = { x: 2, y: 3, type: "click", target_fixed: false };
    const clean = cleanAnalyticsProperties("$pageleave", {
      $current_url: page,
      $heatmap_data: {
        [page]: [{ ...point, text: "secret" }],
        [page + "?secret=1"]: [point],
        [origin + "/profile"]: [point],
      },
    }, origin, true);
    expect(clean?.$heatmap_data).toEqual({ [page]: [point] });
    expect(JSON.stringify(clean)).not.toContain("secret");
  });

  it("permits account identification without email, name or linking an earlier account", () => {
    const clean = cleanAnalyticsProperties("$identify", {
      distinct_id: "account:123",
      $anon_distinct_id: "new-browser-id",
      $set: { email: "private@example.com", name: "Private" },
    }, origin, false);
    expect(clean).toEqual({ distinct_id: "account:123", $anon_distinct_id: "new-browser-id" });
    const unsafe = cleanAnalyticsProperties("$identify", {
      distinct_id: "account:456", $anon_distinct_id: "account:123",
    }, origin, false);
    expect(unsafe).toEqual({ distinct_id: "account:456" });
  });

  it("rejects unexpected event types", () => {
    expect(cleanAnalyticsProperties("$set", { email: "private@example.com" }, origin, false)).toBeNull();
  });
});
