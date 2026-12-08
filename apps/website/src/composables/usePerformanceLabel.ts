/** Stored performance types (credit `performance` column) and the locale key of their label. */
export const PERFORMANCE_TYPES = [
  { value: "dialogues", labelKey: "admin.movieEditor.dialogues" },
  { value: "dialogues & chant", labelKey: "admin.movieEditor.dialoguesAndChant" },
  { value: "chant", labelKey: "admin.movieEditor.chant" },
  { value: "bruitages", labelKey: "projectEditor.performanceBruitages" },
  { value: "narration", labelKey: "projectEditor.performanceNarration" },
] as const;

/** Localizes a stored performance type; unknown free text is shown as stored. */
export function usePerformanceLabel() {
  const { t } = useI18n();
  return (performance: string): string => {
    const known = PERFORMANCE_TYPES.find((type) => type.value === performance.trim().toLowerCase());
    return known ? t(known.labelKey) : performance;
  };
}
