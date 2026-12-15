<template>
  <div
    class="relative w-full overflow-hidden theme-surface-muted theme-surface"
    :class="
      backdropUrl
        ? 'h-[42vh] min-h-[300px] md:h-[50vh] md:min-h-[400px]'
        : 'min-h-[240px] md:min-h-[280px]'
    "
  >
    <div class="absolute inset-0">
      <!-- object-cover crops the backdrop under a dark scrim, so phones take the 780w file even at
           2x density; the 1280w file (about twice the bytes) is only for wider screens. -->
      <img
        v-if="backdropPath"
        class="w-full h-full object-cover"
        :class="blurBackdrop ? 'blur-3xl opacity-50 scale-110' : ''"
        alt="Backdrop"
        fetchpriority="high"
        :sizes="BACKDROP_SIZES"
        :srcset="backdropSrcset"
        :src="resolveMediaImage(backdropPath, { tmdbSize: 'w1280' }) ?? undefined"
      />
      <!-- Non-TMDB backdrops (IGDB) are served as-is: routing them through the image optimizer with a
           self-referencing placeholder left the hero visibly blurry. IGDB resizes per `t_<size>`
           path segment, so the srcset swaps that segment. -->
      <img
        v-else-if="backdropUrl"
        :src="igdbBackdrop?.src ?? backdropUrl"
        :srcset="igdbBackdrop?.srcset"
        :sizes="igdbBackdrop ? BACKDROP_SIZES : undefined"
        class="w-full h-full object-cover"
        :class="blurBackdrop ? 'blur-3xl opacity-50 scale-110' : ''"
        alt="Backdrop"
        fetchpriority="high"
      />
      <div
        v-if="backdropUrl"
        class="absolute inset-0 bg-gradient-to-t from-[var(--app-color-background)] to-transparent"
      ></div>
      <div v-if="backdropUrl" class="absolute inset-0 theme-backdrop-scrim"></div>
    </div>

    <div
      v-if="$slots['top-right']"
      class="absolute top-3 right-3 sm:top-4 sm:right-6 md:top-6 md:right-8 z-10 max-w-[calc(100%-1.5rem)] sm:max-w-md lg:max-w-xl"
    >
      <slot name="top-right"></slot>
    </div>

    <div
      class="absolute bottom-0 left-0 w-full p-4 sm:p-6 md:p-8 flex flex-col md:flex-row gap-4 md:gap-6 items-start md:items-end"
    >
      <div
        :class="[
          imageAspectRatio === 'poster'
            ? 'w-24 sm:w-32 md:w-48 object-cover rounded-lg shadow-xl shrink-0 overflow-hidden'
            : '',
          imageAspectRatio === 'profile'
            ? 'w-24 sm:w-32 md:w-48 rounded-lg overflow-hidden shadow-xl aspect-[2/3] theme-surface-raised theme-input border theme-border-subtle shrink-0'
            : '',
          imageAspectRatio === 'logo'
            ? 'w-24 h-24 sm:w-32 sm:h-32 md:w-48 md:h-48 rounded-xl shadow-xl theme-surface-muted flex items-center justify-center overflow-hidden shrink-0 relative z-10'
            : '',
        ]"
      >
        <img
          v-if="posterPath"
          class="w-full h-auto object-cover"
          :alt="title"
          width="192"
          height="288"
          sizes="(min-width: 768px) 192px, (min-width: 640px) 128px, 96px"
          :srcset="`${resolveMediaImage(posterPath, { tmdbSize: 'w185' })} 185w, ${resolveMediaImage(posterPath, { tmdbSize: 'w342' })} 342w, ${resolveMediaImage(posterPath, { tmdbSize: 'w500' })} 500w`"
          :src="resolveMediaImage(posterPath, { tmdbSize: 'w342' }) ?? undefined"
        />
        <NuxtImg
          v-else-if="imageUrl"
          :src="imageUrl"
          :placeholder="
            getTmdbImagePath(imageUrl, 'url')
              ? (resolveMediaImage(imageUrl, { tmdbSize: 'w92' }) ?? undefined)
              : imageUrl
          "
          :class="[
            'w-full h-full',
            imageAspectRatio === 'logo' ? 'object-contain p-4' : 'object-cover',
          ]"
          :alt="title"
          format="webp"
        />
        <div
          v-else
          class="w-full h-full flex items-center justify-center theme-surface-raised theme-input theme-text-muted text-6xl font-bold uppercase aspect-[2/3]"
        >
          {{ title?.[0] }}
        </div>
      </div>
      <div class="min-w-0 flex-1 max-w-3xl md:pb-4">
        <h1 class="text-2xl sm:text-3xl md:text-5xl leading-tight font-bold break-words">
          {{ title }}
        </h1>
        <div class="flex flex-wrap items-center gap-2 sm:gap-3 mt-3 sm:mt-4">
          <slot name="metadata"></slot>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { resolveMediaImage, getTmdbImagePath } from "@app/shared-logic";
const props = defineProps<{
  title?: string;
  backdropUrl?: string | null;
  blurBackdrop?: boolean;
  imageUrl?: string | null;
  imageAspectRatio?: "poster" | "profile" | "logo";
}>();

const backdropPath = computed(() => getTmdbImagePath(props.backdropUrl, "url"));

const BACKDROP_SIZES = "(max-width: 767px) 420px, max(100vw, 75vh, 535px)";
const backdropSrcset = computed(() =>
  backdropPath.value
    ? `${resolveMediaImage(backdropPath.value, { tmdbSize: "w780" })} 780w, ${resolveMediaImage(backdropPath.value, { tmdbSize: "w1280" })} 1280w`
    : undefined,
);

const IGDB_BACKDROP_URL =
  /^(https:\/\/images\.igdb\.com\/igdb\/image\/upload\/)t_[a-z0-9_]+(\/.+)$/;
const IGDB_BACKDROP_WIDTHS: Array<{ size: string; width: number }> = [
  { size: "screenshot_big", width: 889 },
  { size: "screenshot_huge", width: 1280 },
  { size: "1080p", width: 1920 },
];
const igdbBackdrop = computed(() => {
  const match = props.backdropUrl ? IGDB_BACKDROP_URL.exec(props.backdropUrl) : null;
  const [, base, hash] = match ?? [];
  if (!base || !hash) return null;
  const variants = IGDB_BACKDROP_WIDTHS.map(({ size, width }) => ({
    url: `${base}t_${size}${hash}`,
    width,
  }));
  return {
    src: `${base}t_screenshot_huge${hash}`,
    srcset: variants.map(({ url, width }) => `${url} ${width}w`).join(", "),
  };
});

// The page's inlined CSS pushes the <img> about 100 KB into the HTML, so the browser would find
// the LCP image late. Preloading it from the top of <head> starts the download right away; the
// srcset and sizes must match the <img> so the preloaded file is the one it uses.
useHead({
  link: computed(() =>
    igdbBackdrop.value && !backdropPath.value
      ? [
          {
            rel: "preload",
            as: "image",
            href: igdbBackdrop.value.src,
            imagesrcset: igdbBackdrop.value.srcset,
            imagesizes: BACKDROP_SIZES,
            fetchpriority: "high",
            tagPriority: -14,
          },
        ]
      : backdropPath.value
        ? [
            {
              rel: "preload",
              as: "image",
              // Browsers ignore href when imagesrcset is present; the HTML validator requires it.
              href: resolveMediaImage(backdropPath.value, { tmdbSize: "w1280" }) ?? undefined,
              imagesrcset: backdropSrcset.value,
              imagesizes: BACKDROP_SIZES,
              fetchpriority: "high",
              tagPriority: -14,
            },
          ]
        : [],
  ),
});
const posterPath = computed(() =>
  props.imageAspectRatio === "poster" ? getTmdbImagePath(props.imageUrl, "url") : null,
);
</script>
