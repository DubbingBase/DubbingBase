<template>
  <div class="min-h-screen overflow-x-hidden">
    <!-- Hero Search Section (Full Width) -->
    <section
      class="relative theme-surface-raised py-8 sm:py-16 md:py-24 px-4 flex flex-col items-center justify-center text-center z-20 border-b theme-border-subtle"
    >
      <div class="relative z-10 flex w-full max-w-3xl flex-col sm:block">
        <h1
          class="text-3xl text-balance sm:text-wrap sm:text-5xl md:text-6xl font-extrabold mb-3 sm:mb-4 md:mb-6 tracking-tight theme-text"
        >
          {{ $t("home.hero.title") }}
        </h1>
        <p class="text-base sm:text-lg md:text-xl theme-text-secondary mb-5 sm:mb-8 font-medium">
          {{ $t("home.hero.subtitle") }}
        </p>

        <!-- Subtle Interactive Stats Pill -->
        <div
          data-testid="home-stats"
          class="order-last mt-4 flex-wrap justify-center sm:order-none sm:mt-0 sm:mb-8"
          :class="showHomeStats ? 'flex' : 'hidden sm:invisible sm:flex'"
        >
          <div
            class="grid w-full max-w-sm grid-cols-3 items-center gap-1 px-3 py-1.5 sm:inline-flex sm:w-auto sm:max-w-none md:gap-2 md:px-4 md:py-2 theme-surface-muted backdrop-blur-md border theme-border-subtle theme-border rounded-full shadow-sm text-xs md:text-sm font-medium theme-text-muted transition-all hover:bg-white/60 theme-hover-surface-muted hover:shadow-md theme-hover-border-strong"
          >
            <span
              class="flex flex-col items-center px-2 sm:flex-row sm:gap-1.5 sm:py-1.5 rounded-lg transition-colors theme-hover-text theme-hover-surface-muted cursor-default"
            >
              <span class="theme-text font-bold whitespace-nowrap">{{
                homeStats.voiceActorCount.toLocaleString()
              }}</span>
              <span>{{ $t("home.stats.voiceActors") }}</span>
            </span>
            <span class="hidden w-px h-3.5 theme-surface-muted sm:block"></span>
            <span
              class="flex flex-col items-center px-2 sm:flex-row sm:gap-1.5 sm:py-1.5 rounded-lg transition-colors theme-hover-text theme-hover-surface-muted cursor-default"
            >
              <span class="theme-text font-bold whitespace-nowrap">{{
                homeStats.dubbingProjectCount.toLocaleString()
              }}</span>
              <span>{{ $t("home.stats.projects") }}</span>
            </span>
            <span class="hidden w-px h-3.5 theme-surface-muted sm:block"></span>
            <span
              class="flex flex-col items-center px-2 sm:flex-row sm:gap-1.5 sm:py-1.5 rounded-lg transition-colors theme-hover-text theme-hover-surface-muted cursor-default"
            >
              <span class="theme-text font-bold whitespace-nowrap">{{
                homeStats.workCount.toLocaleString()
              }}</span>
              <span>{{ $t("home.stats.works") }}</span>
            </span>
          </div>
        </div>

        <form
          role="search"
          data-testid="home-search-form"
          class="home-search-form mx-auto flex w-full max-w-2xl flex-col rounded-2xl border text-left text-base theme-border-subtle theme-surface sm:flex-row sm:items-center sm:rounded-full sm:border-0 sm:p-1 sm:shadow-xl md:p-1.5 md:text-lg"
          @submit.prevent="submitHomeSearch"
        >
          <HomeSearchTypeSelect v-model="homeSearchType" class="hidden sm:block" />
          <span
            class="mx-1 hidden h-6 w-px shrink-0 theme-surface-muted sm:block"
            aria-hidden="true"
          ></span>
          <label class="sr-only" for="home-search-input">
            {{ $t("home.hero.searchPlaceholder") }}
          </label>
          <div class="relative min-w-0 flex-1">
            <SearchIcon
              class="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 theme-text-muted sm:hidden"
              aria-hidden="true"
            />
            <input
              id="home-search-input"
              ref="homeSearchInput"
              v-model="homeSearchQuery"
              type="search"
              enterkeyhint="search"
              minlength="2"
              required
              data-testid="home-search-input"
              :placeholder="$t('home.hero.searchPlaceholder')"
              class="peer min-h-13 w-full bg-transparent py-2 pr-4 pl-12 text-base outline-none theme-text theme-placeholder sm:min-h-0 sm:pl-2 sm:pr-2 md:py-3 md:pl-5 md:text-lg"
            />
            <span
              aria-hidden="true"
              class="pointer-events-none absolute inset-y-0 left-12 right-4 hidden items-center text-[var(--app-color-text-placeholder)] max-sm:peer-placeholder-shown:flex"
            >
              {{ $t("search.placeholder") }}
            </span>
          </div>
          <div
            class="flex items-center justify-between gap-2 border-t px-2 py-1 theme-border-subtle sm:contents"
          >
            <HomeSearchTypeSelect
              v-model="homeSearchType"
              control-id="home-search-mobile-type"
              class="sm:hidden"
            />
            <button
              type="submit"
              data-testid="home-search-submit"
              :disabled="!canSubmitHomeSearch"
              class="home-search-submit inline-flex min-h-11 shrink-0 items-center justify-center rounded-full px-4 py-2 text-sm font-bold theme-primary-bg theme-focus transition-all hover:bg-[var(--app-color-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0 sm:text-base md:px-6 md:py-2.5 md:text-lg"
            >
              {{ $t("home.hero.searchButton") }}
            </button>
          </div>
        </form>
      </div>
    </section>

    <!-- Main Content -->
    <div class="max-w-7xl mx-auto p-4 md:p-6 sm:mt-4">
      <div class="space-y-8 md:space-y-12">
        <!-- Trending Movies -->
        <!-- Card links use document navigation so the browser can restore Home on Back. -->
        <section v-if="!errorMovies">
          <h2 class="text-xl md:text-2xl font-bold mb-4 md:mb-6 theme-text tracking-wide">
            {{ $t("home.trendingMovies") }}
          </h2>
          <div
            v-if="isLoadingMovies"
            class="home-card-rail flex gap-3 overflow-x-auto pb-4 sm:gap-4"
          >
            <div
              v-for="i in 4"
              :key="i"
              class="h-54 w-36 theme-surface-muted animate-pulse rounded-xl flex-shrink-0 sm:h-72 sm:w-48"
            ></div>
          </div>
          <HomeScrollRail v-else id="home-movies" :label="$t('home.trendingMovies')">
            <div
              v-for="(movie, index) in trendingMovies"
              :key="movie.id"
              class="w-36 flex-shrink-0 snap-start sm:w-48"
            >
              <NuxtLink
                external
                :to="localePath('/movie/' + movie.id)"
                class="group transition-transform hover:-translate-y-1 block"
              >
                <div
                  class="relative h-54 w-full rounded-xl overflow-hidden mb-3 theme-surface-muted sm:h-72"
                >
                  <NuxtImg
                    v-if="movie.poster_path"
                    :src="resolveMediaImage(movie.poster_path, { tmdbSize: 'w342' }) ?? undefined"
                    :srcset="getTmdbPosterSrcset(movie.poster_path)"
                    :alt="movie.title"
                    format="webp"
                    width="192"
                    height="288"
                    class="object-cover w-full h-full transition duration-300"
                    :loading="index === 0 ? 'eager' : 'lazy'"
                    :fetchpriority="index === 0 ? 'high' : undefined"
                    decoding="async"
                  />
                </div>
                <h3 class="font-semibold text-sm theme-text line-clamp-2">
                  {{ movie.title }}
                </h3>
              </NuxtLink>
            </div>
          </HomeScrollRail>
        </section>

        <!-- Trending Series -->
        <section v-if="!errorSeries">
          <h2 class="text-xl md:text-2xl font-bold mb-4 md:mb-6 theme-text tracking-wide">
            {{ $t("home.trendingSeries") }}
          </h2>
          <div
            v-if="isLoadingSeries"
            class="home-card-rail flex gap-3 overflow-x-auto pb-4 sm:gap-4"
          >
            <div
              v-for="i in 4"
              :key="i"
              class="h-54 w-36 theme-surface-muted animate-pulse rounded-xl flex-shrink-0 sm:h-72 sm:w-48"
            ></div>
          </div>
          <HomeScrollRail v-else id="home-series" :label="$t('home.trendingSeries')">
            <div
              v-for="show in trendingSeries"
              :key="show.id"
              class="w-36 flex-shrink-0 snap-start sm:w-48"
            >
              <NuxtLink
                external
                :to="localePath('/show/' + show.id)"
                class="group transition-transform hover:-translate-y-1 block"
              >
                <div
                  class="relative h-54 w-full rounded-xl overflow-hidden mb-3 theme-surface-muted sm:h-72"
                >
                  <NuxtImg
                    v-if="show.poster_path"
                    :src="resolveMediaImage(show.poster_path, { tmdbSize: 'w342' }) ?? undefined"
                    :srcset="getTmdbPosterSrcset(show.poster_path)"
                    :alt="show.name || show.title"
                    format="webp"
                    width="192"
                    height="288"
                    class="object-cover w-full h-full transition duration-300"
                    loading="lazy"
                    decoding="async"
                  />
                </div>
                <h3 class="font-semibold text-sm theme-text line-clamp-2">
                  {{ show.name || show.title }}
                </h3>
              </NuxtLink>
            </div>
          </HomeScrollRail>
        </section>

        <LazyHomeBelowFoldSections
          hydrate-on-visible
          :trending-games="trendingGames"
          :is-loading-games="isLoadingGames"
          :error-games="errorGames"
          :trending-voice-actors="trendingVoiceActors"
          :is-loading-trending-voice-actors="isLoadingTrendingVoiceActors"
          :error-trending-voice-actors="errorTrendingVoiceActors"
          :top-voice-actors="topVoiceActors"
          :is-loading-top-voice-actors="isLoadingTopVoiceActors"
          :error-top-voice-actors="errorTopVoiceActors"
        />
        <!-- Top Contributors (Admin Only) -->
        <section v-if="isAdmin && !errorTopContributors">
          <h2 class="text-xl md:text-2xl font-bold mb-4 md:mb-6 theme-text tracking-wide">
            {{ $t("home.topContributorsAdmin") }}
          </h2>
          <div
            v-if="isLoadingTopContributors"
            class="home-actor-rail flex gap-4 overflow-x-auto pb-4"
          >
            <div
              v-for="i in 4"
              :key="i"
              class="w-32 flex-shrink-0 flex flex-col items-center gap-3"
            >
              <div class="w-24 h-24 theme-surface-muted rounded-full animate-pulse"></div>
              <div class="h-4 w-20 theme-surface-muted rounded animate-pulse"></div>
            </div>
          </div>
          <HomeScrollRail
            v-else
            id="home-contributors"
            :label="$t('home.topContributorsAdmin')"
            variant="actor"
          >
            <div
              v-for="(contributor, index) in topContributors"
              :key="contributor.user_id"
              class="w-36 flex-shrink-0 snap-start"
            >
              <div
                class="flex flex-col items-center gap-3 group transition-transform hover:-translate-y-1 relative"
              >
                <div
                  class="absolute -top-2 0 bg-yellow-400 text-black font-bold rounded-full w-8 h-8 flex items-center justify-center z-10 shadow-lg border-2 border-white theme-border"
                  style="right: 8px"
                >
                  #{{ index + 1 }}
                </div>
                <div
                  class="relative w-28 h-28 rounded-full overflow-hidden theme-surface-muted border-2 border-transparent group-hover:border-yellow-400 transition-colors shadow-md"
                >
                  <NuxtImg
                    v-if="contributor.raw_user_meta_data?.avatar_url"
                    :src="contributor.raw_user_meta_data.avatar_url"
                    :alt="contributor.raw_user_meta_data?.username || 'Utilisateur'"
                    format="webp"
                    class="object-cover w-full h-full"
                    loading="lazy"
                    decoding="async"
                  />
                  <div
                    v-else
                    class="w-full h-full flex items-center justify-center theme-surface-muted theme-text-muted text-3xl font-bold uppercase"
                  >
                    {{ (contributor.raw_user_meta_data?.username || "U")[0] }}
                  </div>
                </div>
                <div class="text-center w-full">
                  <h3 class="font-semibold text-sm theme-text truncate w-full px-2">
                    {{ contributor.raw_user_meta_data?.username || "Utilisateur" }}
                  </h3>
                  <p class="text-xs theme-text-muted">
                    {{ $t("home.contributions", { count: contributor.score }) }}
                  </p>
                </div>
              </div>
            </div>
          </HomeScrollRail>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { resolveMediaImage, getTmdbImagePath, resolveLocaleLanguage } from "@app/shared-logic";
import type { HomeDataPayload } from "@app/shared-logic";
import { SearchIcon } from "lucide-vue-next";
import HomeSearchTypeSelect from "../components/HomeSearchTypeSelect.vue";
import type { SearchMediaType as HomeSearchType } from "../utils/search-type-display";
import {
  absoluteUrl,
  jsonLdLanguage,
  jsonLdScript,
  openGraphLocale,
  SCHEMA_CONTEXT,
  truncateMetaText,
} from "../utils/structured-data";
import type { ItemList, Organization, WebSite, WithContext } from "schema-dts";
import { ref, computed, watch, type MaybeRefOrGetter } from "vue";

const { isAdmin } = useClientUser();

const { t, locale } = useI18n();
const localePath = useLocalePath();
const siteUrl = useSiteConfig().url;
// Resolves against the site origin only: page paths must already come from `localePath()`, which
// adds the locale prefix (none for the default locale). Assets and the site root are not localized.
const siteAssetUrl = (path: string): string => absoluteUrl(siteUrl, path);
const pageUrl = computed(() => siteAssetUrl(localePath("/")));
const homeSearchQuery = ref("");
const homeSearchInput = ref<HTMLInputElement | null>(null);
const homeSearchType = ref<HomeSearchType>("movie");
const canSubmitHomeSearch = computed(
  () => homeSearchQuery.value.trim().length >= 2 && Boolean(homeSearchType.value),
);

const submitHomeSearch = (): void => {
  const query = homeSearchQuery.value.trim();
  if (query.length < 2 || !homeSearchType.value) {
    homeSearchInput.value?.focus();
    return;
  }

  void navigateTo({
    path: localePath("/search"),
    query: { q: query, type: homeSearchType.value },
  });
};

const ogLocale = computed(() => openGraphLocale(locale.value));

const supabase = useSupabaseClient();

useOgImage(() => ({ type: "home" }), {
  url: () => siteAssetUrl("/android-chrome-512x512.png"),
  width: 512,
  height: 512,
  twitterCard: "summary",
});

useHead({
  titleTemplate: null, // Override global titleTemplate to avoid duplicated DubbingBase
  title: computed(() => {
    // In FR: "La base de données mondiale du doublage | DubbingBase"
    // In EN: "The Dubbing & Voice Actor Database | DubbingBase"
    return `${t("home.meta.title")} | DubbingBase`;
  }),
  meta: [
    {
      name: "description",
      content: computed(() => {
        const desc = t("home.meta.description");
        return truncateMetaText(desc);
      }),
    },
    {
      name: "keywords",
      content: computed(() => t("home.meta.keywords")),
    },
    { property: "og:title", content: computed(() => t("home.meta.ogTitle")) },
    {
      property: "og:description",
      content: computed(() => {
        const desc = t("home.meta.ogDescription");
        return truncateMetaText(desc);
      }),
    },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "DubbingBase" },
    { property: "og:locale", content: ogLocale },
    { name: "twitter:title", content: computed(() => t("home.meta.ogTitle")) },
    {
      name: "twitter:description",
      content: computed(() => {
        const desc = t("home.meta.ogDescription");
        return truncateMetaText(desc);
      }),
    },
  ],
  link: [
    { rel: "preconnect", href: "https://image.tmdb.org" },
    { rel: "dns-prefetch", href: "https://image.tmdb.org" },
    { rel: "preconnect", href: "https://images.igdb.com" },
    { rel: "dns-prefetch", href: "https://images.igdb.com" },
  ],
  script: computed(() => [
    jsonLdScript([
      {
        "@context": SCHEMA_CONTEXT,
        "@type": "WebSite",
        name: "DubbingBase",
        url: pageUrl.value,
        description: t("home.meta.description"),
        inLanguage: jsonLdLanguage(locale.value),
        potentialAction: {
          "@type": "SearchAction",
          target: siteAssetUrl(`${localePath("/search")}?q={search_term_string}`),
        },
      } satisfies WithContext<WebSite>,
      {
        "@context": SCHEMA_CONTEXT,
        "@type": "Organization",
        name: "DubbingBase",
        url: siteAssetUrl("/"),
        logo: siteAssetUrl("/android-chrome-512x512.png"),
        sameAs: ["https://x.com/DubbingBase", "https://instagram.com/dubbingbase"],
      } satisfies WithContext<Organization>,
      {
        "@context": SCHEMA_CONTEXT,
        "@type": "ItemList",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: t("footer.movies"),
            url: siteAssetUrl(localePath("/movies")),
          },
          {
            "@type": "ListItem",
            position: 2,
            name: t("footer.series"),
            url: siteAssetUrl(localePath("/series")),
          },
          {
            "@type": "ListItem",
            position: 3,
            name: t("footer.voiceActors"),
            url: siteAssetUrl(localePath("/voice-actors")),
          },
        ],
      } satisfies WithContext<ItemList>,
    ]),
  ]),
});

const trendingLanguage = computed(() => resolveLocaleLanguage(locale.value) || "en-US");

function useHomeSection<T>(
  section: string,
  handler: () => Promise<T>,
  defaultValue: () => T,
  enabled: MaybeRefOrGetter<boolean> = true,
  server = true,
) {
  return useAsyncData(() => `home-${section}:${trendingLanguage.value}`, handler, {
    default: defaultValue,
    getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp),
    lazy: true,
    server,
    watch: [trendingLanguage],
    enabled,
  });
}

type TrendingMovieCard = {
  id: number;
  title?: string;
  poster_path: string | null;
};

type TrendingShowCard = {
  id: number;
  name?: string;
  title?: string;
  poster_path: string | null;
};

const moviesData = useHomeSection(
  "movies",
  async () => {
    const response = await $fetch<{
      results?: TrendingMovieCard[];
    }>("/api/trending/movies", {
      query: { lang: trendingLanguage.value, projection: "card" },
    });
    return response.results ?? [];
  },
  () => [],
);

const seriesData = useHomeSection(
  "series",
  async () => {
    const response = await $fetch<{ results?: TrendingShowCard[] }>("/api/trending/shows", {
      query: { lang: trendingLanguage.value, projection: "card" },
    });
    return response.results ?? [];
  },
  () => [],
);

const gamesData = useHomeSection(
  "games",
  () =>
    $fetch<HomeDataPayload["trendingGames"]>("/api/trending/games", {
      query: { lang: trendingLanguage.value, projection: "card" },
    }),
  () => [],
  true,
  false,
);

const trendingVoiceActorsData = useHomeSection(
  "trending-voice-actors",
  () =>
    $fetch<HomeDataPayload["trendingVoiceActors"]>("/api/trending/voice-actors", {
      query: { projection: "home" },
    }),
  () => [],
  true,
  false,
);

const topVoiceActorsData = useHomeSection(
  "top-voice-actors",
  () =>
    $fetch<HomeDataPayload["topVoiceActors"]>("/api/top-voice-actors", {
      query: { limit: 10, projection: "home" },
    }),
  () => [],
  true,
  false,
);

const topContributorsData = useHomeSection(
  "top-contributors",
  () =>
    $fetch<HomeDataPayload["topContributors"]>("/api/top-contributors", {
      query: { limit: 10, projection: "home" },
    }),
  () => [],
  isAdmin,
);

watch(isAdmin, (enabled) => {
  if (enabled && topContributorsData.status.value === "idle") {
    void topContributorsData.execute();
  }
});

const homeRequest = useRequestEvent();
const homeStatsData = useHomeSection(
  "stats",
  () =>
    $fetch<HomeDataPayload["homeStats"]>("/api/home-stats").catch((error: unknown) => {
      if (homeRequest) homeRequest.context.disablePublicPageCache = true;
      throw error;
    }),
  () => ({ voiceActorCount: 0, dubbingProjectCount: 0, workCount: 0 }),
);

const trendingMovies = computed(() => moviesData.data.value);
const trendingSeries = computed(() => seriesData.data.value);
const trendingGames = computed(() => gamesData.data.value);
const trendingVoiceActors = computed(() => trendingVoiceActorsData.data.value);
const topVoiceActors = computed(() => topVoiceActorsData.data.value);
const topContributors = computed(() => topContributorsData.data.value);
const homeStats = computed(() => homeStatsData.data.value);
const showHomeStats = computed(
  () => !homeStatsData.pending.value && homeStats.value.voiceActorCount > 0,
);

function getTmdbPosterSrcset(image: string | null | undefined): string | undefined {
  const path = getTmdbImagePath(image);
  if (!path) return undefined;
  return `${resolveMediaImage(path, { tmdbSize: "w185" })} 1x, ${resolveMediaImage(path, { tmdbSize: "w342" })} 2x`;
}

const isLoadingMovies = moviesData.pending;
const isLoadingSeries = seriesData.pending;
// Below-the-fold sections skip SSR, so their status is "idle" until hydration; treat that as
// loading so the server HTML ships the skeleton instead of an empty rail.
function isSectionLoading(status: Readonly<Ref<string>>): ComputedRef<boolean> {
  return computed(() => status.value === "idle" || status.value === "pending");
}
const isLoadingGames = isSectionLoading(gamesData.status);
const isLoadingTrendingVoiceActors = isSectionLoading(trendingVoiceActorsData.status);
const isLoadingTopVoiceActors = isSectionLoading(topVoiceActorsData.status);
const isLoadingTopContributors = topContributorsData.pending;

const errorMovies = computed(() => moviesData.error.value?.message || "");
const errorSeries = computed(() => seriesData.error.value?.message || "");
const errorGames = computed(() => gamesData.error.value?.message || "");
const errorTrendingVoiceActors = computed(() => trendingVoiceActorsData.error.value?.message || "");
const errorTopVoiceActors = computed(() => topVoiceActorsData.error.value?.message || "");
const errorTopContributors = computed(() => topContributorsData.error.value?.message || "");
</script>

<style scoped>
.home-search-form:has(input:focus-visible) {
  outline: 2px solid var(--app-color-focus);
  outline-offset: 2px;
}

.home-search-form input:focus-visible {
  outline: none;
}

@media (width < 640px) {
  .home-search-form input::placeholder {
    color: transparent;
  }

  .home-search-submit:disabled {
    background: var(--app-color-surface-muted);
    color: var(--app-color-text-placeholder);
    opacity: 1;
  }
}

.home-card-rail {
  content-visibility: auto;
  contain-intrinsic-size: auto 17rem;
}

@media (min-width: 640px) {
  .home-card-rail {
    contain-intrinsic-size: auto 22rem;
  }
}

.home-actor-rail {
  content-visibility: auto;
  contain-intrinsic-size: auto 12rem;
}
</style>
