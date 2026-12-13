import type { PostHog } from "posthog-js";
import { ANALYTICS_CONSENT_KEY } from "~/utils/analytics-consent";
import {
  publicAnalyticsPath,
  replayRouteAllowed,
  safeAnalyticsUrl,
  safeReferrer,
  setAnalyticsCapture,
} from "~/utils/analytics";

// Injected at build time by nuxt.config.ts.
declare const __VERSION__: string;

type PendingEvent = {
  name: string;
  properties: Record<string, string | number>;
  timestamp: Date;
};

const MAX_PENDING_EVENTS = 50;
const safeProperties = new Set([
  "distinct_id", "$device_id", "$session_id", "$window_id", "$lib", "$lib_version",
  "$browser", "$browser_version", "$os", "$os_version", "$device_type", "$user_agent",
  "$screen_height", "$screen_width", "$viewport_height", "$viewport_width",
  "$process_person_profile", "$is_identified", "$time", "$timezone", "$timezone_offset",
  "$prev_pageview_duration", "$prev_pageview_max_scroll_percentage",
  "$prev_pageview_last_scroll_percentage", "$prev_pageview_id", "$pageview_id",
  "$geoip_disable", "application", "app_version", "filter", "result_count", "entity_type",
]);

export default defineNuxtPlugin({
  name: "posthog",
  setup(nuxtApp) {
    const { consent, readConsent } = useAnalyticsConsent();
    const router = useRouter();
    const user = useSupabaseUser();
    const error = useError();
    const enabled = !import.meta.dev && !import.meta.test && process.env.NODE_ENV !== "test";
    let posthog: PostHog | undefined;
    let loading = false;
    let mounted = false;
    let navigating = false;
    let lastPath: string | null = null;
    const pending: PendingEvent[] = [];

    function capture(event: PendingEvent): void {
      if (!enabled || !consent.value?.analytics) return;
      if (!posthog) {
        if (pending.length === MAX_PENDING_EVENTS) pending.shift();
        pending.push(event);
        return;
      }
      try {
        posthog.capture(event.name, event.properties, { timestamp: event.timestamp });
      } catch {
        // Telemetry must not interrupt product interactions.
      }
    }

    function recordPage(): void {
      const path = publicAnalyticsPath(router.currentRoute.value.path);
      if (error.value || !path) {
        lastPath = null;
        return;
      }
      if (!consent.value?.analytics || path === lastPath) return;
      lastPath = path;
      capture({
        name: "$pageview",
        properties: { $current_url: window.location.origin + path },
        timestamp: new Date(),
      });
    }

    function canRecordReplay(): boolean {
      return Boolean(
        mounted && !navigating && !error.value && !user.value &&
        consent.value?.analytics && consent.value.replay &&
        replayRouteAllowed(new URL(window.location.href)),
      );
    }

    function syncReplay(): void {
      if (!posthog) return;
      if (canRecordReplay()) {
        posthog.startSessionRecording();
      } else {
        posthog.stopSessionRecording();
      }
    }

    async function initialize(): Promise<void> {
      if (!enabled || !consent.value?.analytics || posthog || loading) return;
      loading = true;
      try {
        const { default: sdk } = await import("posthog-js");
        // Consent can be withdrawn while the lazy chunk is loading.
        if (!consent.value?.analytics) return;
        sdk.init("phc_me2esmRfMkokDSbTzKQfNHaUZgpBOAqgi2921wCYOtP", {
          api_host: "https://n.dubbingbase.com",
          defaults: "2026-05-30",
          person_profiles: "never",
          persistence: "localStorage",
          opt_out_capturing_persistence_type: "localStorage",
          opt_out_persistence_by_default: true,
          capture_pageview: false,
          capture_pageleave: true,
          autocapture: false,
          capture_exceptions: false,
          capture_dead_clicks: false,
          capture_heatmaps: false,
          disable_surveys: true,
          advanced_disable_flags: true,
          disable_session_recording: true,
          capture_performance: false,
          enable_recording_console_log: false,
          mask_all_text: true,
          mask_all_element_attributes: true,
          session_recording: {
            maskAllInputs: true,
            maskTextSelector: "*",
            blockSelector: "header, footer, form, input, textarea, select, [contenteditable], [data-ph-private], img, video, canvas, iframe",
            recordHeaders: false,
            recordBody: false,
            maskCapturedNetworkRequestFn: () => null,
          },
          before_send(event) {
            if (!event || !consent.value?.analytics) return null;
            if (event.event === "$snapshot") return canRecordReplay() ? event : null;
            const source: Record<string, unknown> = event.properties ?? {};
            const properties: Record<string, unknown> = {};
            for (const [key, value] of Object.entries(source)) {
              if (safeProperties.has(key) &&
                (typeof value === "string" || typeof value === "number" || typeof value === "boolean")) {
                properties[key] = value;
              }
            }
            const origin = window.location.origin;
            const url = safeAnalyticsUrl(source.$current_url, origin);
            if (url) {
              properties.$current_url = url;
              properties.$pathname = new URL(url).pathname;
              properties.$host = window.location.host;
            }
            const referrer = safeReferrer(source.$referrer, origin);
            if (referrer) {
              properties.$referrer = referrer;
              properties.$referring_domain = new URL(referrer).hostname;
            }
            const initialReferrer = safeReferrer(source.$initial_referrer, origin);
            if (initialReferrer) {
              properties.$initial_referrer = initialReferrer;
              properties.$initial_referring_domain = new URL(initialReferrer).hostname;
            }
            if ((event.event === "$pageview" || event.event === "$pageleave") && !url) return null;
            properties.application = "website";
            properties.app_version = __VERSION__;
            event.properties = properties;
            return event;
          },
        });
        sdk.opt_in_capturing({ captureEventName: false });
        sdk.register({ application: "website", app_version: __VERSION__ });
        posthog = sdk;
        for (const event of pending.splice(0)) capture(event);
        syncReplay();
      } catch {
        pending.length = 0;
      } finally {
        loading = false;
      }
    }

    function activate(): void {
      if (!mounted || !enabled || !consent.value?.analytics) return;
      recordPage();
      window.setTimeout(() => void initialize(), 0);
    }

    function refreshConsent(): void {
      // Preserve the choice for this document when storage is unavailable.
      try {
        window.localStorage.getItem(ANALYTICS_CONSENT_KEY);
      } catch {
        return;
      }
      readConsent();
    }

    readConsent();
    setAnalyticsCapture((event) => {
      capture({
        name: event.name,
        properties: "properties" in event ? event.properties : {},
        timestamp: new Date(),
      });
    });

    watch(consent, (next, previous) => {
      if (!next?.analytics) {
        pending.length = 0;
        lastPath = null;
        if (posthog) {
          posthog.stopSessionRecording();
          posthog.opt_out_capturing();
          // Dispose remote SDK timers and listeners on withdrawal.
          window.location.reload();
        }
      } else if (previous?.replay && !next.replay && posthog) {
        posthog.stopSessionRecording();
        window.location.reload();
      } else {
        activate();
        syncReplay();
      }
    }, { flush: "sync" });

    router.beforeEach(() => {
      navigating = true;
      posthog?.stopSessionRecording();
    });
    router.afterEach((_to, _from, failure) => {
      if (failure) {
        navigating = false;
        syncReplay();
      }
    });
    nuxtApp.hook("page:finish", () => {
      navigating = false;
      if (mounted) recordPage();
      syncReplay();
    });
    watch(user, syncReplay, { flush: "sync" });
    watch(error, syncReplay, { flush: "sync" });

    nuxtApp.hook("app:mounted", () => {
      mounted = true;
      navigating = false;
      activate();
      window.addEventListener("storage", (event) => {
        if (event.key === ANALYTICS_CONSENT_KEY || event.key === null) refreshConsent();
      });
      window.addEventListener("focus", refreshConsent);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) refreshConsent();
      });
    });
  },
});
