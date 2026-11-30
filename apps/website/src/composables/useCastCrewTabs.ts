import type { DubbingProjectCrewMember } from "@app/shared-logic";

export type CastCrewTab = "cast" | "crew";

/**
 * Cast / Crew tabs of a media page. The Crew tab only exists while the active dubbing project has
 * crew; without it the page shows the cast alone, as before.
 */
export function useCastCrewTabs(
  crew: () => readonly DubbingProjectCrewMember[] | undefined,
  castCount: () => number,
) {
  const { t } = useI18n();
  const selected = ref<CastCrewTab>("cast");

  const crewMembers = computed(() => (crew() ?? []).filter((member) => member.person));
  const crewCount = computed(
    () => new Set(crewMembers.value.map((member) => member.person?.id)).size,
  );
  const hasCrew = computed(() => crewCount.value > 0);
  const activeTab = computed<CastCrewTab>({
    get: () => (hasCrew.value ? selected.value : "cast"),
    set: (value) => {
      selected.value = value;
    },
  });
  const tabs = computed(() => [
    { key: "cast" as const, label: t("details.tabCast"), count: castCount() },
    { key: "crew" as const, label: t("details.tabCrew"), count: crewCount.value },
  ]);

  return { activeTab, tabs, hasCrew, crewMembers };
}
