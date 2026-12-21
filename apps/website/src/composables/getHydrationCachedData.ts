interface HydrationPayloadContext<T> {
  isHydrating?: boolean;
  payload: { data: Record<string, T | undefined> };
}

/** Reuses Nuxt payload data only during the initial client hydration pass. */
export function getHydrationCachedData<T>(
  key: string,
  nuxtApp: HydrationPayloadContext<T>,
): T | undefined {
  return nuxtApp.isHydrating ? nuxtApp.payload.data[key] : undefined;
}

interface RenderPayloadContext<T> extends HydrationPayloadContext<T> {
  /** Set while the server renders a request; absent in the browser. */
  ssrContext?: object;
}

/**
 * Like `getHydrationCachedData`, and also reuses data an earlier component already loaded under
 * the same key during the same server render. A show page and its season and episode pages all
 * load the show: without this the nested page fetches it again, which doubled the TMDB calls of
 * every episode page.
 */
export function getRenderCachedData<T>(
  key: string,
  nuxtApp: RenderPayloadContext<T>,
): T | undefined {
  return nuxtApp.isHydrating || nuxtApp.ssrContext ? nuxtApp.payload.data[key] : undefined;
}
