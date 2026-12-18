import { ref, watch, type Ref } from "vue";
import type { MediaRef } from "../utils/contribution-tasks";

/** Page of a work, for the kinds that have one. */
export function mediaPagePath(media: MediaRef): string | null {
  if (media.kind === "movie") return `/movie/${media.contentId}`;
  if (media.kind === "tv") return `/show/${media.contentId}`;
  if (media.kind === "video_game") return `/game/${media.contentId}`;
  return null;
}

/** Resolves the title of a work (titles are not stored in the database). */
export function useContributionMediaTitle(media: Ref<MediaRef>) {
  const { locale } = useI18n();
  const title = ref<string | null>(null);
  let request = 0;

  watch(
    () => `${media.value.kind}:${media.value.contentId}`,
    async () => {
      const current = ++request;
      title.value = null;
      try {
        const data = await $fetch<{ title: string | null }>("/api/contribution-media-title", {
          query: { kind: media.value.kind, id: media.value.contentId, language: locale.value },
          retry: 0,
        });
        if (current === request) title.value = data.title;
      } catch {
        if (current === request) title.value = null;
      }
    },
    { immediate: true },
  );

  return title;
}
