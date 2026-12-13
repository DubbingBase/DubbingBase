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

  function readConsent(): void {
    try {
      consent.value = parseAnalyticsConsent(window.localStorage.getItem(ANALYTICS_CONSENT_KEY));
    } catch {
      consent.value = null;
    }
    ready.value = true;
  }

  function saveConsent(analytics: boolean, replay: boolean): void {
    const next = createAnalyticsConsent(analytics, replay);
    try {
      window.localStorage.setItem(ANALYTICS_CONSENT_KEY, JSON.stringify(next));
    } catch {
      // If storage is unavailable, consent only lasts for this page.
    }
    consent.value = next;
    settingsOpen.value = false;
  }

  return { consent, ready, settingsOpen, readConsent, saveConsent };
}
