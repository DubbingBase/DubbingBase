import type { PostHog, PostHogConfig } from "posthog-js";
import {
  ANALYTICS_CONSENT_KEY,
  clearAnalyticsTrackingStorage,
  hasAnalyticsConsent,
} from "~/utils/analytics-consent";
import {
  publicAnalyticsPath,
  replayRouteAllowed,
  safeAnalyticsUrl,
  setAnalyticsCapture,
} from "~/utils/analytics";
import { cleanAnalyticsProperties } from "~/utils/analytics-payload";

// Injected at build time by nuxt.config.ts.
declare const __VERSION__: string;

type PendingEvent = {
  name: string;
  properties: Record<string, string | number | boolean>;
  timestamp: Date;
  accountId: string | null;
};

const POSTHOG_TOKEN = "phc_me2esmRfMkokDSbTzKQfNHaUZgpBOAqgi2921wCYOtP";
const MAX_PENDING_EVENTS = 50;
const MAX_EXPIRY_CHECK_DELAY = 24 * 60 * 60 * 1000;

const clickCapture: PostHogConfig["autocapture"] = {
  dom_event_allowlist: ["click"],
  element_allowlist: ["a", "button"],
  capture_copied_text: false,
  capture_value_css_selector_allowlist: [],
  css_selector_ignorelist: [
    ".ph-no-autocapture",
    "[data-ph-no-autocapture]",
    ".ph-no-capture",
    "form",
    "input",
    "textarea",
    "select",
    "[contenteditable]",
    "[data-ph-private]",
  ],
};

export default defineNuxtPlugin({
  name: "posthog",
  setup(nuxtApp) {
    const { consent, readConsent, storageFailed } = useAnalyticsConsent();
    const router = useRouter();
    const user = useSupabaseUser();
    const error = useError();
    const enabled = !import.meta.dev && !import.meta.test && process.env.NODE_ENV !== "test";
    let posthog: PostHog | undefined;
    let loading = false;
    let mounted = false;
    let navigating = false;
    let identityReady = false;
    let reloading = false;
    let withdrawn = false;
    let replayRequested = false;
    let interactionsEnabled = false;
    let expiryTimer: number | undefined;
    let lastPath: string | null = null;
    const pending: PendingEvent[] = [];

    function allowed(): boolean {
      return enabled && !reloading && hasAnalyticsConsent(consent.value);
    }

    function accountId(): string | null {
      const id = user.value?.id;
      return id ? "account:" + id : null;
    }

    function safeCall(action: () => void): void {
      try {
        action();
      } catch {
        // Analytics and SDK errors must never affect product interactions.
      }
    }

    function clearTrackingStorage(): void {
      safeCall(() => clearAnalyticsTrackingStorage(window.localStorage, POSTHOG_TOKEN));
      safeCall(() => clearAnalyticsTrackingStorage(window.sessionStorage, POSTHOG_TOKEN));
      // Remove only legacy cookies belonging to this project, if present.
      safeCall(() => {
        for (const cookie of document.cookie.split(";")) {
          const key = cookie.trim().split("=")[0];
          if (!key?.startsWith("ph_" + POSTHOG_TOKEN + "_")) continue;
          document.cookie = key + "=; Max-Age=0; Path=/; SameSite=Lax";
          document.cookie = key + "=; Max-Age=0; Path=/; Domain=dubbingbase.com; SameSite=Lax";
        }
      });
    }

    function stopReplay(): void {
      if (!posthog || !replayRequested) return;
      replayRequested = false;
      safeCall(() => posthog?.stopSessionRecording());
    }

    function syncIdentity(): void {
      if (!posthog || !allowed()) return;
      const sdk = posthog;
      identityReady = false;
      const target = accountId();
      const current = sdk.get_distinct_id();

      // Never merge anonymous replay history or another account into a login.
      // Reset to a fresh anonymous identity before identifying the account.
      if ((target && current !== target) || (!target && current.startsWith("account:"))) {
        stopReplay();
        sdk.reset(true);
      }
      sdk.register({ application: "website", app_version: __VERSION__ });
      identityReady = true;
      if (target && sdk.get_distinct_id() !== target) sdk.identify(target);
    }

    function capture(event: PendingEvent): void {
      if (!allowed()) return;
      if (!posthog) {
        if (pending.length === MAX_PENDING_EVENTS) pending.shift();
        pending.push(event);
        return;
      }
      // A lazy import may finish after a login/logout. Never reattribute an
      // earlier event to a different authenticated account.
      if (!identityReady || event.accountId !== accountId()) return;
      safeCall(() =>
        posthog?.capture(event.name, event.properties, { timestamp: event.timestamp }),
      );
    }

    function track(name: string, properties: PendingEvent["properties"] = {}): void {
      capture({
        name,
        properties: {
          $current_url: safeAnalyticsUrl(window.location.href, window.location.origin) ?? "",
          ...properties,
        },
        timestamp: new Date(),
        accountId: accountId(),
      });
    }

    function recordPage(): void {
      const path = publicAnalyticsPath(router.currentRoute.value.path);
      if (error.value || !path) {
        lastPath = null;
        return;
      }
      if (!allowed() || path === lastPath) return;
      lastPath = path;
      track("$pageview", { $current_url: window.location.origin + path });
    }

    function interactionAllowed(): boolean {
      return Boolean(
        allowed() && mounted && !navigating && !error.value &&
        replayRouteAllowed(new URL(window.location.href)),
      );
    }

    function canRecordReplay(): boolean {
      return Boolean(interactionAllowed() && !user.value && consent.value?.replay);
    }

    function syncFeatures(): void {
      const sdk = posthog;
      if (!sdk) return;
      const next = interactionAllowed();
      if (next !== interactionsEnabled) {
        interactionsEnabled = next;
        safeCall(() => sdk.set_config({
          autocapture: next ? clickCapture : false,
          capture_heatmaps: next,
        }));
      }
      if (canRecordReplay()) {
        if (!replayRequested) {
          replayRequested = true;
          // Default start respects the project's 10% sample; do not override it.
          safeCall(() => sdk.startSessionRecording());
        }
      } else {
        stopReplay();
      }
    }

    async function initialize(): Promise<void> {
      if (!allowed() || posthog || loading) return;
      loading = true;
      try {
        const { default: sdk } = await import("posthog-js");
        // Consent can be withdrawn or expire while the lazy chunk loads.
        if (!allowed()) return;
        sdk.init(POSTHOG_TOKEN, {
          api_host: "https://n.dubbingbase.com",
          defaults: "2026-05-30",
          person_profiles: "identified_only",
          persistence: "localStorage",
          opt_out_capturing_persistence_type: "localStorage",
          opt_out_persistence_by_default: true,
          capture_pageview: false,
          capture_pageleave: true,
          // Enable click capture and heatmaps only on eligible public routes.
          autocapture: false,
          capture_heatmaps: false,
          capture_exceptions: {
            capture_unhandled_errors: true,
            capture_unhandled_rejections: true,
            capture_console_errors: false,
          },
          capture_dead_clicks: false,
          disable_surveys: true,
          advanced_disable_flags: true,
          disable_session_recording: true,
          disable_capture_url_hashes: true,
          capture_performance: {
            web_vitals: true,
            network_timing: false,
            web_vitals_attribution: false,
          },
          enable_recording_console_log: false,
          mask_all_text: true,
          mask_all_element_attributes: true,
          session_recording: {
            sampleRate: 0.1,
            maskAllInputs: true,
            maskAllElementAttributes: true,
            maskTextSelector: "*",
            blockSelector: "header, footer, form, input, textarea, select, [contenteditable], [data-ph-private], .ph-no-capture, img, video, canvas, iframe",
            recordHeaders: false,
            recordBody: false,
            maskCapturedNetworkRequestFn: () => null,
          },
          before_send(event) {
            if (!event || !allowed() || !identityReady) return null;
            if (event.event === "$snapshot") return canRecordReplay() ? event : null;

            const source: Record<string, unknown> = event.properties ?? {};
            const distinctId = source.distinct_id;
            const target = accountId();
            if (typeof distinctId === "string" &&
              (target ? distinctId !== target : distinctId.startsWith("account:"))) {
              return null;
            }
            const properties = cleanAnalyticsProperties(
              event.event,
              source,
              window.location.origin,
              interactionAllowed(),
            );
            if (!properties) return null;
            properties.application = "website";
            properties.app_version = __VERSION__;
            event.properties = properties;
            return event;
          },
        });

        sdk.opt_in_capturing({ captureEventName: false });
        posthog = sdk;
        syncIdentity();
        for (const event of pending.splice(0)) capture(event);
        syncFeatures();
      } catch {
        identityReady = false;
        pending.length = 0;
      } finally {
        loading = false;
      }
    }

    function activate(): void {
      if (!mounted || !allowed()) return;
      recordPage();
      window.setTimeout(() => void initialize(), 0);
    }

    function scheduleExpiry(): void {
      if (expiryTimer !== undefined) window.clearTimeout(expiryTimer);
      const choice = consent.value;
      if (!choice) return;
      const remaining = choice.expiresAt - Date.now();
      if (remaining <= 0) {
        consent.value = null;
        return;
      }
      expiryTimer = window.setTimeout(scheduleExpiry, Math.min(remaining, MAX_EXPIRY_CHECK_DELAY));
    }

    function refreshConsent(): void {
      readConsent();
      scheduleExpiry();
    }

    function withdraw(): void {
      withdrawn = true;
      pending.length = 0;
      lastPath = null;
      identityReady = false;
      stopReplay();
      const sdk = posthog;
      if (!sdk) {
        clearTrackingStorage();
        return;
      }
      safeCall(() => sdk.opt_out_capturing());
      safeCall(() => sdk.set_config({
        disable_persistence: true,
        disable_external_dependency_loading: true,
        capture_heatmaps: false,
        autocapture: false,
        capture_exceptions: false,
        capture_performance: false,
        capture_pageleave: false,
        disable_session_recording: true,
      }));
      interactionsEnabled = false;
      clearTrackingStorage();

      // Dispose SDK listeners/timers after withdrawal. Do not reload if
      // storage failed: that could restore a stale persisted acceptance.
      if (!storageFailed.value) {
        reloading = true;
        window.location.reload();
      }
    }

    readConsent();
    if (!hasAnalyticsConsent(consent.value)) clearTrackingStorage();
    setAnalyticsCapture((event) => {
      track(event.name, "properties" in event ? event.properties : {});
    });

    watch(consent, (next, previous) => {
      scheduleExpiry();
      if (!hasAnalyticsConsent(next)) {
        if (previous?.analytics || posthog) withdraw();
        return;
      }
      if (posthog && withdrawn) {
        // A withdrawal with unavailable storage leaves the SDK opted out in
        // this document. Resume only on a fresh document with a saved choice.
        if (!storageFailed.value) {
          reloading = true;
          window.location.reload();
        }
        return;
      }
      if (next && next.decidedAt !== previous?.decidedAt) {
        track("analytics_consent_granted", {
          consent_version: next.version,
          consent_decided_at: next.decidedAt,
          replay_consent: next.replay,
        });
      }
      if (posthog && !identityReady) safeCall(syncIdentity);
      activate();
      syncFeatures();
    }, { flush: "sync" });

    router.beforeEach(() => {
      navigating = true;
      syncFeatures();
    });
    router.afterEach((to, from, failure) => {
      // Query/hash-only transitions reuse the page and may not emit page:finish.
      if (failure || to.path === from.path) {
        navigating = false;
        syncFeatures();
      }
    });
    nuxtApp.hook("page:finish", () => {
      navigating = false;
      if (mounted) recordPage();
      syncFeatures();
    });
    watch(() => user.value?.id, () => {
      if (!allowed()) return;
      safeCall(syncIdentity);
      syncFeatures();
    }, { flush: "sync" });
    watch(error, syncFeatures, { flush: "sync" });

    nuxtApp.hook("app:mounted", () => {
      mounted = true;
      navigating = false;
      scheduleExpiry();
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
