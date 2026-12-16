<template>
  <div class="max-w-7xl mx-auto p-4 md:p-6 lg:p-8 min-h-screen">
    <div class="mb-8">
      <h1 class="text-3xl md:text-4xl font-bold theme-text mb-2">
        {{ $t("footer.movies") }}
      </h1>
      <p class="theme-text-secondary theme-text-muted">
        {{ $t("movie.heroDescription") }}
      </p>
    </div>

    <!-- Loading State -->
    <div
      v-if="isLoading"
      class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 md:gap-6"
    >
      <div
        v-for="i in 10"
        :key="i"
        class="w-full h-64 md:h-80 theme-surface-muted animate-pulse rounded-xl"
      ></div>
    </div>

    <!-- Error State -->
    <div v-else-if="error" class="theme-status-danger p-6 rounded-xl border">
      <h2 class="text-lg font-semibold mb-2">{{ $t("common.error") }}</h2>
      <p>{{ error }}</p>
    </div>

    <!-- Movies Grid -->
    <div
      v-else
      class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 md:gap-6"
    >
      <NuxtLink
        v-for="movie in movies"
        :key="movie.id"
        :to="localePath('/movie/' + movie.id)"
        class="group cursor-pointer block"
      >
        <div
          class="relative w-full aspect-[2/3] rounded-xl overflow-hidden mb-3 theme-surface-muted shadow-md transition-transform duration-300 group-hover:-translate-y-1 group-hover:shadow-xl"
        >
          <NuxtImg
            v-if="movie.poster_path"
            :src="resolveMediaImage(movie.poster_path, { tmdbSize: 'w342' }) ?? undefined"
            :alt="movie.title"
            format="webp"
            decoding="async"
            class="object-cover w-full h-full transition duration-500"
          />
        </div>
        <h2
          class="font-semibold text-sm md:text-base theme-text line-clamp-2 theme-hover-primary-text transition-colors"
        >
          {{ movie.title }}
        </h2>
      </NuxtLink>
    </div>
  </div>
</template>

<script setup lang="ts">
import { disablePublicPageCache } from "../utils/public-page-cache";
import { absoluteUrl, collectionPageNodes, jsonLdScript } from "../utils/structured-data";
import { resolveMediaImage } from "@app/shared-logic";
import { computed } from "vue";
import { resolveLocaleLanguage } from "@app/shared-logic";

const { t, locale } = useI18n();
const localePath = useLocalePath();
const siteUrl = useSiteConfig().url;
const trendingLanguage = computed(() => resolveLocaleLanguage(locale.value) || "en-US");

useHead({
  title: computed(() => t("seo.moviesPageTitle")),
  meta: [
    {
      name: "description",
      content: computed(() => t("seo.moviesPageDescription")),
    },
    {
      name: "keywords",
      content: computed(() => t("seo.movies")),
    },
  ],
  link: [
    { rel: "preconnect", href: "https://image.tmdb.org" },
    { rel: "dns-prefetch", href: "https://image.tmdb.org" },
  ],
});

type TrendingMovieCard = {
  id: number;
  title?: string;
  poster_path: string | null;
};

const {
  data,
  pending: isLoading,
  error,
} = await useAsyncData(
  () => `movies-page:${trendingLanguage.value}`,
  async () => {
    const data = await $fetch<{ results?: TrendingMovieCard[] }>("/api/trending/movies", {
      query: { lang: trendingLanguage.value, projection: "card" },
    });
    return data?.results ?? [];
  },
  {
    watch: [trendingLanguage],
    getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp),
  },
);

if (error.value) disablePublicPageCache();

const movies = computed(() => data.value || []);

useHead({
  script: computed(() => {
    return [
      jsonLdScript(
        collectionPageNodes({
          name: t("seo.moviesPageTitle"),
          description: t("seo.moviesPageDescription"),
          url: absoluteUrl(siteUrl, localePath("/movies")),
          locale: locale.value,
          breadcrumb: [
            { name: t("nav.home"), url: absoluteUrl(siteUrl, localePath("/")) },
            { name: t("footer.movies"), url: absoluteUrl(siteUrl, localePath("/movies")) },
          ],
          items: movies.value.map((movie) => ({
            name: movie.title,
            url: absoluteUrl(siteUrl, localePath(`/movie/${movie.id}`)),
            image: resolveMediaImage(movie.poster_path, { tmdbSize: "w342" }),
          })),
        }),
      ),
    ];
  }),
});
</script>
