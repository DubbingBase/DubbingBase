import { computed, onMounted, ref, type Ref } from "vue";
import { isOriginalVersionQuery } from "../utils/media-cast";

const STORAGE_KEY = "dubbingbase-french-dub";

function frenchDubRegion(language: string | null | undefined): "fr-fr" | "fr-ca" | null {
  const value = language?.toLowerCase();
  return value === "fr-fr" || value === "fr-ca" ? value : null;
}

export function useRegionalDubSelection<Project extends { id: number; language?: string | null }>(
  projects: Readonly<Ref<readonly Project[]>>,
  locale: Readonly<Ref<string>>,
) {
  const route = useRoute();
  const preference = ref<ReturnType<typeof frenchDubRegion>>(null);

  onMounted(() => {
    const browserLanguages = navigator.languages?.length
      ? navigator.languages
      : [navigator.language];
    const hint = browserLanguages.map(frenchDubRegion).find((region) => region !== null) ?? null;
    try {
      preference.value = frenchDubRegion(localStorage.getItem(STORAGE_KEY)) ?? hint;
    } catch {
      preference.value = hint;
    }
  });

  function rememberDubLanguage(language: string | null | undefined) {
    if (!import.meta.client || locale.value !== "fr") return;
    const region = frenchDubRegion(language);
    if (!region) return;
    preference.value = region;
    try {
      localStorage.setItem(STORAGE_KEY, region);
    } catch {
      // The preference still applies on this page when browser storage is unavailable.
    }
  }

  const originalVersionRequested = computed(() => isOriginalVersionQuery(route.query.dub));
  const explicitDubProject = computed(() => {
    const requestedId = Number(route.query.dub);
    return Number.isSafeInteger(requestedId)
      ? projects.value.find((project) => project.id === requestedId)
      : undefined;
  });
  // This is the public, URL-driven choice. Keep head tags independent of browser preferences.
  const routeDubProject = computed(() =>
    originalVersionRequested.value ? undefined : (explicitDubProject.value ?? projects.value[0]),
  );
  const activeDubProject = computed(() => {
    if (originalVersionRequested.value || explicitDubProject.value || locale.value !== "fr") {
      return routeDubProject.value;
    }

    return (
      (preference.value
        ? projects.value.find((project) => frenchDubRegion(project.language) === preference.value)
        : undefined) ?? routeDubProject.value
    );
  });

  return { activeDubProject, routeDubProject, originalVersionRequested, rememberDubLanguage };
}
