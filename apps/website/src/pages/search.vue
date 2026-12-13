<template>
  <div class="min-h-screen theme-bg theme-text">
    <div class="mx-auto max-w-5xl px-4 py-4 sm:py-8 md:px-6 md:py-12">
      <header class="mb-2 sm:mb-4 md:mb-8">
        <h1 class="text-2xl font-bold tracking-tight sm:text-3xl md:text-4xl">
          {{ t("search.title") }}
        </h1>
        <p class="mt-2 hidden theme-text-secondary sm:block">
          {{ t("search.description") }}
        </p>
      </header>

      <div
        class="sticky top-[68px] z-10 -mx-4 mb-3 space-y-2 border-b px-4 pt-1 pb-2 backdrop-blur-xl theme-bg theme-border-subtle sm:mb-4 sm:space-y-3 sm:pt-0 sm:pb-3 md:-mx-6 md:mb-6 md:space-y-4 md:px-6 md:pb-4"
      >
        <label class="sr-only" for="search-page-input">
          {{ t("search.placeholder") }}
        </label>
        <div class="relative">
          <SearchIcon
            class="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 theme-text-secondary"
          />
          <input
            id="search-page-input"
            ref="searchInput"
            v-model="query"
            type="search"
            enterkeyhint="search"
            role="combobox"
            data-testid="search-input"
            :placeholder="t('search.placeholder')"
            class="w-full rounded-full border py-3 pl-12 pr-12 text-base shadow-sm outline-none theme-border theme-surface-raised theme-text theme-placeholder theme-focus"
            :aria-expanded="!loading && results.length > 0"
            :aria-controls="results.length > 0 ? 'search-results-listbox' : undefined"
            :aria-activedescendant="activeResultId"
            @keydown.down.prevent="navigateResults(1)"
            @keydown.up.prevent="navigateResults(-1)"
            @keydown.enter.prevent="selectCurrent"
          />
          <button
            v-if="query"
            type="button"
            class="absolute right-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full theme-text-muted theme-hover-surface-muted theme-focus sm:right-2 sm:size-9"
            :aria-label="t('search.clear')"
            @pointerdown="keepInputFocus"
            @click="clearSearch"
          >
            <XIcon class="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <SearchFilters v-model="selectedFilter" />
      </div>

      <section id="search-results" aria-live="polite" aria-atomic="false" :aria-busy="loading">
        <p
          v-if="timedOut && !loading"
          class="mb-3 rounded-xl px-4 py-3 text-sm theme-surface-muted theme-text-secondary"
        >
          {{ t("search.incompleteResults") }}
        </p>
        <div v-if="loading && results.length > 0" role="status" class="sr-only">
          {{ t("common.searching") }}
        </div>
        <div
          v-if="loading && results.length === 0"
          role="status"
          aria-busy="true"
          class="flex flex-col items-center justify-center gap-3 py-8 theme-text-muted md:py-16"
        >
          <Loader2Icon class="h-7 w-7 animate-spin" />
          <span>{{ t("common.searching") }}</span>
        </div>

        <div
          v-else-if="results.length > 0"
          id="search-results-listbox"
          role="listbox"
          :aria-label="t('search.results')"
          :class="['flex flex-col gap-2 sm:gap-3', loading ? 'pointer-events-none opacity-60' : '']"
        >
          <SearchResultItem
            v-for="(item, index) in results"
            :key="`${item.media_type}-${item.id}`"
            :result="item"
            :href="localePath(getSearchResultRoute(item))"
            :media-type-label="getMediaTypeLabel(item.media_type)"
            :selected="index === selectedIndex"
            :disabled="loading"
            :id="resultId(item)"
            role="option"
            :aria-selected="index === selectedIndex"
            @select="handleSelect(item)"
          />
        </div>

        <div
          v-else-if="!loading && error"
          role="alert"
          class="flex w-full flex-col items-center rounded-2xl border px-6 py-8 text-center theme-border-subtle theme-surface-raised sm:py-10"
        >
          <span
            class="mb-3 flex h-12 w-12 items-center justify-center rounded-full theme-surface-muted theme-text-secondary"
          >
            <SearchIcon class="h-5 w-5" aria-hidden="true" />
          </span>
          <p class="font-semibold theme-text">{{ t("search.error") }}</p>
          <button
            type="button"
            class="mt-4 min-h-10 rounded-full px-5 py-2 text-sm font-semibold theme-focus theme-selected"
            @click="retrySearch"
          >
            {{ t("search.retry") }}
          </button>
        </div>
        <div
          v-else-if="!loading && queryReady && !timedOut"
          class="flex w-full flex-col items-center rounded-2xl border px-6 py-8 text-center theme-border-subtle theme-surface-raised sm:py-10"
        >
          <span
            class="mb-3 flex h-12 w-12 items-center justify-center rounded-full theme-surface-muted theme-text-secondary"
          >
            <SearchIcon class="h-5 w-5" aria-hidden="true" />
          </span>
          <p class="font-semibold theme-text">{{ t("search.noResults") }}</p>
          <p class="mt-1 text-sm theme-text-muted">{{ t("search.noResultsHint") }}</p>
        </div>
        <div
          v-else-if="!loading && !queryReady"
          class="flex w-full flex-col items-center rounded-2xl border px-6 py-8 text-center theme-border-subtle theme-surface-raised sm:py-10"
        >
          <span
            class="mb-3 flex h-12 w-12 items-center justify-center rounded-full theme-surface-muted theme-text-secondary"
          >
            <SearchIcon class="h-5 w-5" aria-hidden="true" />
          </span>
          <p class="font-semibold theme-text">{{ t("search.emptyState") }}</p>
          <p class="mt-1 text-sm theme-text-muted">
            {{ query.trim() ? t("search.typeMore") : t("search.emptyStateHint") }}
          </p>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { Loader2Icon, SearchIcon, XIcon } from "lucide-vue-next";
import { fetchSearchPageData, type SearchMediaType, type SearchResult } from "@app/shared-logic";
import SearchFilters from "../components/SearchFilters.vue";
import SearchResultItem from "../components/SearchResultItem.vue";
import type { SearchFilter } from "../utils/search-routes";
import { getSearchResultRoute } from "../utils/search-routes";
import { searchTypeOptions } from "../utils/search-type-display";
import { trackAnalytics } from "~/utils/analytics";

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();

const queryFromRoute = (value: unknown): string => (typeof value === "string" ? value : "");

const query = ref(queryFromRoute(route.query.q));
const results = ref<SearchResult[]>([]);
const loading = ref(false);
const error = ref(false);
const timedOut = ref(false);
const filterFromRoute = (value: unknown): SearchFilter =>
  searchTypeOptions.find((filter) => filter === value) ?? "all";
const selectedFilter = ref<SearchFilter>(filterFromRoute(route.query.type));
const selectedIndex = ref(-1);
const searchInput = ref<HTMLInputElement | null>(null);
let activeController: AbortController | null = null;
let cachedSearch: {
  term: string;
  language: string;
  categories: Array<{ type: SearchMediaType; expiresAt: number; results: SearchResult[] }>;
} | null = null;

const hasQuery = computed(() => query.value.trim().length > 0);
const queryReady = computed(() => query.value.trim().length >= 2);
const mediaTypeLabelKeys: Record<SearchResult["media_type"], string> = {
  movie: "search.movie",
  tv: "search.tv",
  person: "search.actor",
  voice_actor: "search.voiceActor",
  character: "search.character",
  video_game: "search.videoGame",
  audiobook: "search.audiobook",
  podcast: "search.podcast",
  advertisement: "search.advertisement",
  toy: "search.toy",
};

const getMediaTypeLabel = (type: SearchResult["media_type"]): string => t(mediaTypeLabelKeys[type]);
const resultId = (item: SearchResult): string => `search-result-${item.media_type}-${item.id}`;
const activeResultId = computed(() => {
  const item = results.value[selectedIndex.value];
  return item ? resultId(item) : undefined;
});

let debounceTimeout: ReturnType<typeof setTimeout> | null = null;
let searchVersion = 0;
const markKeyboardModality = (event: KeyboardEvent): void => {
  if (
    event.isComposing ||
    event.keyCode === 229 ||
    !["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
  ) {
    return;
  }

  document.documentElement.dataset.inputModality = "keyboard";
};
const markPointerModality = (event: PointerEvent): void => {
  document.documentElement.dataset.inputModality = event.pointerType;
};

const syncSearchToUrl = (value: string, filter: SearchFilter): void => {
  const currentQuery = queryFromRoute(route.query.q);
  const currentFilter = filterFromRoute(route.query.type);
  if (currentQuery === value && currentFilter === filter) return;

  void router.replace({
    query: {
      ...route.query,
      q: value || undefined,
      type: filter === "all" ? undefined : filter,
    },
  });
};

const performSearch = async (
  searchTerm: string,
  filter: SearchFilter,
  version: number,
): Promise<void> => {
  const controller = new AbortController();
  activeController = controller;
  const language = String(locale.value);
  const startedAt = Date.now();
  try {
    const data = await fetchSearchPageData(
      searchTerm,
      controller.signal,
      language,
      filter === "all" ? undefined : filter,
    );
    if (version === searchVersion) {
      results.value = data.results;
      timedOut.value = data.timedOut ?? false;
      cachedSearch = {
        term: searchTerm,
        language,
        categories: data.cached.map(({ type, maxAgeMs, results }) => ({
          type,
          expiresAt: startedAt + maxAgeMs,
          results,
        })),
      };
      error.value = false;
      trackAnalytics({
        name: "search_performed",
        properties: { filter, result_count: data.results.length },
      });
    }
  } catch {
    if (version === searchVersion && !controller.signal.aborted) {
      results.value = [];
      error.value = true;
    }
  } finally {
    if (version === searchVersion) loading.value = false;
    if (activeController === controller) activeController = null;
  }
};

const scheduleSearch = (value: string, debounce: boolean): void => {
  const trimmed = value.trim();
  const filter = selectedFilter.value;
  searchVersion += 1;
  activeController?.abort();
  const version = searchVersion;
  selectedIndex.value = -1;
  timedOut.value = false;
  syncSearchToUrl(trimmed, filter);

  if (debounceTimeout) {
    clearTimeout(debounceTimeout);
    debounceTimeout = null;
  }
  if (trimmed.length < 2) {
    cachedSearch = null;
    results.value = [];
    loading.value = false;
    error.value = false;
    return;
  }

  if (cachedSearch?.term === trimmed && cachedSearch.language === String(locale.value)) {
    const cached = cachedSearch.categories.find(
      (entry) => entry.type === filter && entry.expiresAt > Date.now(),
    );
    if (cached) {
      results.value = cached.results;
      trackAnalytics({
        name: "search_performed",
        properties: { filter, result_count: cached.results.length },
      });
      loading.value = false;
      error.value = false;
      return;
    }
  }

  loading.value = true;
  if (debounce) {
    debounceTimeout = setTimeout(
      () => {
        debounceTimeout = null;
        void performSearch(trimmed, filter, version);
      },
      filter === "all" ? 125 : 300,
    );
  } else {
    void performSearch(trimmed, filter, version);
  }
};

const retrySearch = (): void => scheduleSearch(query.value, false);
/** Clear the current query and return focus to the search field. */
const clearSearch = (): void => {
  query.value = "";
  void nextTick(() => searchInput.value?.focus());
};
/** Keep the search field focused when a touch user applies a category filter. */
const keepInputFocus = (event: PointerEvent): void => {
  if (event.pointerType === "touch") event.preventDefault();
};

const handleSelect = (item: SearchResult): void => {
  trackAnalytics({
    name: "search_result_selected",
    properties: { entity_type: item.media_type },
  });
  void router.push(localePath(getSearchResultRoute(item)));
};

/** Open the selected result, or the first result when none is selected. */
const selectCurrent = (): void => {
  if (loading.value) return;

  const item = results.value[selectedIndex.value] ?? results.value[0];
  if (item) handleSelect(item);
};

const navigateResults = (direction: number): void => {
  if (loading.value || results.value.length === 0) return;
  selectedIndex.value = Math.min(
    Math.max(selectedIndex.value + direction, 0),
    results.value.length - 1,
  );
};

watch(
  [query, selectedFilter, locale],
  ([value, filter, language], [, previousFilter, previousLanguage]) => {
    const scopeChanged = filter !== previousFilter || language !== previousLanguage;
    if (scopeChanged) results.value = [];
    scheduleSearch(value, !scopeChanged);
  },
);
watch([() => route.query.q, () => route.query.type], ([value, type]) => {
  const nextQuery = queryFromRoute(value);
  if (nextQuery !== query.value.trim()) query.value = nextQuery;
  selectedFilter.value = filterFromRoute(type);
});

useHead({
  title: computed(() => t("search.title")),
  link: [
    { rel: "preconnect", href: "https://image.tmdb.org" },
    { rel: "dns-prefetch", href: "https://image.tmdb.org" },
    { rel: "preconnect", href: "https://images.igdb.com" },
    { rel: "dns-prefetch", href: "https://images.igdb.com" },
  ],
});

useSeoMeta({
  description: () => t("search.description"),
  robots: computed(() => (hasQuery.value ? "noindex, follow" : "index, follow")),
});

onMounted(() => {
  document.addEventListener("keydown", markKeyboardModality, true);
  document.addEventListener("pointerdown", markPointerModality, true);
  if (!hasQuery.value || window.matchMedia("(min-width: 640px) and (pointer: fine)").matches) {
    void nextTick(() => searchInput.value?.focus());
  }
  scheduleSearch(query.value, false);
});

onUnmounted(() => {
  if (debounceTimeout) clearTimeout(debounceTimeout);
  activeController?.abort();
  document.removeEventListener("keydown", markKeyboardModality, true);
  document.removeEventListener("pointerdown", markPointerModality, true);
  delete document.documentElement.dataset.inputModality;
  searchVersion += 1;
});
</script>
