export const ANALYTICS_CONSENT_KEY = "dubbingbase-analytics-consent";
export const CONSENT_VERSION = 1;
export const CONSENT_DURATION = 180 * 24 * 60 * 60 * 1000;

export interface AnalyticsConsent {
  version: number;
  analytics: boolean;
  replay: boolean;
  expiresAt: number;
}

export function createAnalyticsConsent(
  analytics: boolean,
  replay: boolean,
  now = Date.now(),
): AnalyticsConsent {
  return {
    version: CONSENT_VERSION,
    analytics,
    replay: analytics && replay,
    expiresAt: now + CONSENT_DURATION,
  };
}

export function parseAnalyticsConsent(
  raw: string | null,
  now = Date.now(),
): AnalyticsConsent | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value !== "object" ||
      value === null ||
      !("version" in value) ||
      value.version !== CONSENT_VERSION ||
      !("analytics" in value) ||
      typeof value.analytics !== "boolean" ||
      !("replay" in value) ||
      typeof value.replay !== "boolean" ||
      !("expiresAt" in value) ||
      typeof value.expiresAt !== "number" ||
      !Number.isFinite(value.expiresAt) ||
      value.expiresAt <= now ||
      value.expiresAt > now + CONSENT_DURATION ||
      (value.replay && !value.analytics)
    ) {
      return null;
    }
    return {
      version: value.version,
      analytics: value.analytics,
      replay: value.replay,
      expiresAt: value.expiresAt,
    };
  } catch {
    return null;
  }
}
