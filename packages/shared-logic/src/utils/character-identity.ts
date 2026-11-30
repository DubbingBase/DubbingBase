import { isRecord } from "./narrow";

/** Localized display labels of a global character, keyed by locale (`fr`, `pt-BR`, ...). */
export type CharacterLabels = Readonly<Record<string, string>>;

/** Keep only the non-empty text labels of a stored `localized_names` value. */
export function parseCharacterLabels(value: unknown): CharacterLabels {
  if (!isRecord(value)) return {};
  const labels: Record<string, string> = {};
  for (const [locale, label] of Object.entries(value)) {
    if (typeof label === "string" && label.trim() !== "") labels[locale] = label;
  }
  return labels;
}

/**
 * The name to display for a global character: the label for the exact locale, then the one for its
 * language (`fr-FR` falls back to `fr`), then the default name. Labels are display-only; they never
 * replace the text credited in a title.
 */
export function resolveCharacterName(
  character: { name: string; localized_names: unknown },
  locale?: string | null,
): string {
  const labels = parseCharacterLabels(character.localized_names);
  if (locale) {
    const exact = labels[locale];
    if (exact !== undefined) return exact;
    const language = locale.split("-")[0];
    const base = language === undefined ? undefined : labels[language];
    if (base !== undefined) return base;
  }
  return character.name;
}
