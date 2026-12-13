import {
  ANALYTICS_CONSENT_KEY,
  createAnalyticsConsent,
  parseAnalyticsConsent,
  type AnalyticsConsent,
} from "~/utils/analytics-consent";

export function useAnalyticsConsent() {
  const consent = useState<AnalyticsConsent | null>("analytics-consent", () => null);
  const ready = useState("analytics-consent-ready", () => false);
  const settingsOpen = useState("analytics-consent-settings", () => false);
  const storageFailed = useState("analytics-consent-storage-failed", () => false);

  function readConsent(): void {
    if (storageFailed.value && ready.value) return;
    try {
      consent.value = parseAnalyticsConsent(window.localStorage.getItem(ANALYTICS_CONSENT_KEY));
    } catch {
      storageFailed.value = true;
      consent.value = null;
    }
    ready.value = true;
  }

  function saveConsent(analytics: boolean, replay: boolean): void {
    const next = createAnalyticsConsent(analytics, replay);
    try {
      window.localStorage.setItem(ANALYTICS_CONSENT_KEY, JSON.stringify(next));
      storageFailed.value = false;
    } catch {
      // Never restore a stale choice over a new in-memory refusal.
      storageFailed.value = true;
      try {
        window.localStorage.removeItem(ANALYTICS_CONSENT_KEY);
      } catch {
        // Storage is unavailable.
      }
    }
    consent.value = next;
    settingsOpen.value = false;
  }

  return { consent, ready, settingsOpen, storageFailed, readConsent, saveConsent };
}
