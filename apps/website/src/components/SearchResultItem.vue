<template>
  <a
    :href="href"
    class="group flex w-full cursor-pointer items-center gap-3 rounded-2xl border p-2.5 text-left no-underline transition theme-surface theme-border-subtle theme-focus theme-hover-surface-muted theme-hover-border-strong sm:gap-4 sm:p-4"
    :class="selected ? 'theme-selected theme-border-strong' : ''"
    :aria-label="accessibleLabel"
    :aria-disabled="disabled || undefined"
    @click="handleClick"
  >
    <div
      class="relative flex h-[68px] w-[50px] shrink-0 items-center justify-center overflow-hidden rounded-xl theme-surface-muted sm:h-[76px] sm:w-[56px]"
    >
      <NuxtImg
        v-if="imagePath"
        :src="imagePath"
        :alt="displayName"
        width="48"
        height="64"
        loading="lazy"
        decoding="async"
        class="h-full w-full object-cover"
      />
      <Gamepad2Icon
        v-else-if="result.media_type === 'video_game'"
        class="h-6 w-6 theme-text-muted"
      />
      <ImageIcon v-else class="h-6 w-6 theme-text-muted" />
    </div>

    <div class="min-w-0 flex-1">
      <div class="flex items-center gap-2">
        <span
          class="min-w-0 flex-1 line-clamp-2 text-sm font-semibold tracking-[0.01em] theme-text transition group-hover:text-[var(--app-color-primary)] sm:line-clamp-1 sm:truncate sm:text-base"
        >
          {{ displayName }}
        </span>
        <span
          :title="mediaTypeLabel"
          aria-hidden="true"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border theme-border-subtle theme-border-strong theme-surface-muted theme-text-secondary"
        >
          <component :is="mediaTypeIcon" class="h-4 w-4" :class="mediaTypeIconColor" />
        </span>
      </div>

      <div class="mt-1 flex min-w-0 items-center gap-2 truncate text-xs theme-text-muted sm:mt-1.5">
        <span class="shrink-0 sm:hidden">{{ mediaTypeLabel }}</span>
        <span v-if="releaseYear || relatedCompany" class="sm:hidden">&bull;</span>
        <span v-if="releaseYear" class="shrink-0">
          {{ releaseYear }}
        </span>
        <span
          v-if="releaseYear && (relatedCompany || result.overview)"
          :class="{ 'hidden sm:inline': !relatedCompany }"
          >&bull;</span
        >
        <span v-if="relatedCompany" class="truncate">{{ relatedCompany }}</span>
        <span v-if="relatedCompany && result.overview" class="hidden sm:inline">&bull;</span>
        <span v-if="result.overview" class="hidden truncate sm:inline">
          {{ result.overview }}
        </span>
      </div>
    </div>
  </a>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { Component } from "vue";
import {
  BookOpenIcon,
  DramaIcon,
  FilmIcon,
  Gamepad2Icon,
  ImageIcon,
  MegaphoneIcon,
  MicIcon,
  RadioIcon,
  SmileIcon,
  TvIcon,
  UserIcon,
} from "lucide-vue-next";
import { VOICE_ACTOR_IMAGE_BUCKET, type SearchResult } from "@app/shared-logic";
import { useMediaImage } from "~/composables/useMediaImage";

const mediaImage = useMediaImage();

const props = defineProps<{
  result: SearchResult;
  /** Destination URL, so modified clicks (middle click, ctrl/cmd) open a new tab natively. */
  href: string;
  mediaTypeLabel: string;
  selected: boolean;
  disabled?: boolean;
}>();

const mediaTypeIcons: Record<SearchResult["media_type"], Component> = {
  movie: FilmIcon,
  tv: TvIcon,
  person: UserIcon,
  voice_actor: MicIcon,
  character: DramaIcon,
  video_game: Gamepad2Icon,
  audiobook: BookOpenIcon,
  podcast: RadioIcon,
  advertisement: MegaphoneIcon,
  toy: SmileIcon,
};

const mediaTypeIconColors: Record<SearchResult["media_type"], string> = {
  movie: "text-[var(--app-color-search-movie)]",
  tv: "text-[var(--app-color-search-tv)]",
  person: "text-[var(--app-color-search-person)]",
  voice_actor: "text-[var(--app-color-search-voice-actor)]",
  character: "text-[var(--app-color-search-character)]",
  video_game: "text-[var(--app-color-search-video-game)]",
  audiobook: "text-[var(--app-color-search-audiobook)]",
  podcast: "text-[var(--app-color-search-podcast)]",
  advertisement: "text-[var(--app-color-search-advertisement)]",
  toy: "text-[var(--app-color-search-toy)]",
};

const emit = defineEmits<{
  select: [];
}>();

/** Handle plain left clicks with client-side navigation; let the browser handle modified clicks. */
const handleClick = (event: MouseEvent): void => {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  if (!props.disabled) emit("select");
};

const displayName = computed(
  () =>
    props.result.title ||
    props.result.name ||
    props.result.voice_actor_name ||
    [props.result.firstname, props.result.lastname].filter(Boolean).join(" ") ||
    props.result.author_name ||
    props.result.brand ||
    props.result.product_line ||
    String(props.result.id),
);
const mediaTypeIcon = computed(() => mediaTypeIcons[props.result.media_type]);
const mediaTypeIconColor = computed(() => mediaTypeIconColors[props.result.media_type]);

const imagePath = computed(() => {
  const { media_type, poster_path, profile_path, profile_picture, cover } = props.result;
  if (media_type === "movie" || media_type === "tv") {
    return mediaImage(poster_path || profile_path, { tmdbSize: "w185" });
  }
  if (media_type === "person") return mediaImage(profile_path, { tmdbSize: "w500" });
  if (media_type === "voice_actor") {
    return (
      mediaImage(profile_picture, { storageBucket: VOICE_ACTOR_IMAGE_BUCKET }) ??
      mediaImage(profile_path, { tmdbSize: "w500" })
    );
  }
  if (media_type === "video_game") {
    return mediaImage(cover?.image_id ?? cover?.url, { igdbSize: "cover_big" });
  }
  return mediaImage(poster_path || profile_path || cover?.url);
});
const releaseYear = computed(() => {
  const date = props.result.release_date || props.result.first_air_date;
  if (date) return date.substring(0, 4);
  return props.result.first_release_date
    ? new Date(props.result.first_release_date * 1000).getFullYear().toString()
    : undefined;
});
const relatedCompany = computed(() => props.result.manufacturer || props.result.brand);
const accessibleLabel = computed(() =>
  [displayName.value, props.mediaTypeLabel, releaseYear.value, relatedCompany.value]
    .filter(Boolean)
    .join(", "),
);
</script>
