import { describe, expect, it } from "vitest";
import {
  CONSENT_DURATION,
  clearAnalyticsTrackingStorage,
  createAnalyticsConsent,
  hasAnalyticsConsent,
  parseAnalyticsConsent,
} from "../src/utils/analytics-consent";
import {
  publicAnalyticsPath,
  replayRouteAllowed,
  safeAnalyticsUrl,
  safeReferrer,
} from "../src/utils/analytics";

describe("analytics consent", () => {
  const now = 1_000_000;
  it("remembers refusal and acceptance", () => {
    for (const enabled of [false, true]) {
      const choice = createAnalyticsConsent(enabled, enabled, now);
      expect(parseAnalyticsConsent(JSON.stringify(choice), now)).toEqual(choice);
    }
  });

  it("rejects expired, malformed and unknown consent", () => {
    const choice = createAnalyticsConsent(true, true, now);
    expect(parseAnalyticsConsent(JSON.stringify(choice), now + CONSENT_DURATION)).toBeNull();
    expect(parseAnalyticsConsent("not JSON", now)).toBeNull();
    expect(parseAnalyticsConsent(null, now)).toBeNull();
    expect(parseAnalyticsConsent(JSON.stringify({ ...choice, version: 99 }), now)).toBeNull();
    expect(parseAnalyticsConsent(JSON.stringify({ ...choice, analytics: false }), now)).toBeNull();
  });

  it("stores the exact decision time and rejects stale versions or extended expiry", () => {
    const choice = createAnalyticsConsent(true, false, now);
    expect(choice.decidedAt).toBe(now);
    expect(choice.expiresAt).toBe(now + CONSENT_DURATION);
    expect(parseAnalyticsConsent(JSON.stringify({ ...choice, version: 1 }), now)).toBeNull();
    expect(parseAnalyticsConsent(JSON.stringify({ ...choice, expiresAt: choice.expiresAt + 1 }), now)).toBeNull();
    expect(parseAnalyticsConsent(JSON.stringify(choice), now - 1)).toBeNull();
    expect(hasAnalyticsConsent(choice, choice.expiresAt - 1)).toBe(true);
    expect(hasAnalyticsConsent(choice, choice.expiresAt)).toBe(false);
    expect(hasAnalyticsConsent(createAnalyticsConsent(false, false, now), now)).toBe(false);
  });

  it("cleans only tracking keys belonging to this PostHog project", () => {
    const values = new Map([
      ["ph_test_posthog", "id"],
      ["ph_test_posthog_session", "session"],
      ["ph_test_window_id", "window"],
      ["ph_other_posthog", "other"],
      ["__ph_opt_in_out_test", "0"],
      ["dubbingbase-analytics-consent", "choice"],
      ["dubbingbase-theme", "dark"],
      ["sb-example-auth-token", "auth"],
    ]);
    const storage = {
      get length() { return values.size; },
      key: (index: number) => [...values.keys()][index] ?? null,
      removeItem: (key: string) => { values.delete(key); },
    };
    clearAnalyticsTrackingStorage(storage, "test");
    expect([...values.keys()]).toEqual([
      "ph_other_posthog",
      "__ph_opt_in_out_test",
      "dubbingbase-analytics-consent",
      "dubbingbase-theme",
      "sb-example-auth-token",
    ]);
  });

  it("requires analytics for replay", () => {
    expect(createAnalyticsConsent(false, true, now).replay).toBe(false);
  });
});

describe("analytics privacy", () => {
  const origin = "https://dubbingbase.com";

  it("keeps public pages but removes queries and hashes", () => {
    expect(safeAnalyticsUrl(origin + "/fr/search?q=private#token", origin)).toBe(origin + "/fr/search");
    expect(publicAnalyticsPath("/ja/movie/42")).toBe("/ja/movie/42");
  });

  it("does not capture private or arbitrary routes", () => {
    for (const path of ["/admin/users", "/fr/profile", "/login", "/movie/42/projects/new", "/movie/private"]) {
      expect(publicAnalyticsPath(path)).toBeNull();
      expect(replayRouteAllowed(new URL(origin + path))).toBe(false);
    }
    expect(safeAnalyticsUrl("https://example.com/private", origin)).toBeUndefined();
  });

  it("reduces external referrers to their origin", () => {
    expect(safeReferrer("https://example.com/private?q=secret", origin)).toBe("https://example.com");
    expect(safeReferrer(origin + "/profile?secret=1", origin)).toBeUndefined();
  });

  it("restricts replay to public pages without queries or fragments", () => {
    expect(replayRouteAllowed(new URL(origin + "/movie/42"))).toBe(true);
    expect(replayRouteAllowed(new URL(origin + "/search"))).toBe(false);
    expect(replayRouteAllowed(new URL(origin + "/movie/42?dub=1"))).toBe(false);
    expect(replayRouteAllowed(new URL(origin + "/movie/42#token"))).toBe(false);
  });
});
