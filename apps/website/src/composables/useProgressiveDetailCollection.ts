import { computed, ref, shallowRef, watch } from "vue";
import type { WatchSource } from "vue";
import type { PaginatedResponse } from "@app/shared-logic";
import { getHydrationCachedData } from "./getHydrationCachedData";

interface ProgressiveDetailCollectionOptions<T> {
  key: string | (() => string);
  fetchPage: (page: number) => Promise<PaginatedResponse<T> | null>;
  watch?: WatchSource[];
  cacheHydration?: boolean;
}

export async function useProgressiveDetailCollection<T>(
  options: ProgressiveDetailCollectionOptions<T>,
) {
  const {
    data: firstPageData,
    pending,
    error,
  } = await useAsyncData(options.key, () => options.fetchPage(1), {
    watch: options.watch,
    ...(options.cacheHydration
      ? {
          getCachedData: (key, nuxtApp) =>
            getHydrationCachedData<PaginatedResponse<T> | null>(key, nuxtApp),
        }
      : {}),
  });

  const extraItems = shallowRef<T[]>([]);
  const loadedPage = ref(1);
  const loadingMore = ref(false);
  let requestVersion = 0;

  function resetLoadedPages() {
    requestVersion += 1;
    extraItems.value = [];
    loadedPage.value = 1;
    loadingMore.value = false;
  }

  watch(firstPageData, resetLoadedPages);
  if (options.watch && options.watch.length > 0) {
    watch(options.watch, resetLoadedPages);
  }

  const firstPageItems = computed<T[]>(() => firstPageData.value?.data ?? []);
  const items = computed<T[]>(() => [...firstPageItems.value, ...extraItems.value]);
  const totalItems = computed(() => firstPageData.value?.pagination.totalItems ?? 0);

  async function loadMore(): Promise<void> {
    if (loadingMore.value || items.value.length >= totalItems.value) return;
    const version = requestVersion;
    const nextPage = loadedPage.value + 1;
    loadingMore.value = true;
    try {
      const response = await options.fetchPage(nextPage);
      if (version !== requestVersion || !response) return;
      if (response.data.length > 0) {
        extraItems.value = [...extraItems.value, ...response.data];
      }
      loadedPage.value = nextPage;
    } finally {
      if (version === requestVersion) {
        loadingMore.value = false;
      }
    }
  }

  return {
    items,
    firstPageItems,
    totalItems,
    pending,
    error,
    loadingMore,
    loadMore,
  };
}
