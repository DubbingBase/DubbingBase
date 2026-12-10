import { SimpleCache, type CacheKv } from "./cache";
import { TMDBClient } from "./api/tmdb";
import { TVDBClient } from "./api/tvdb";
import { IgdbClient } from "./api/igdb";
import { OpenLibraryClient } from "./api/openlibrary";
import { PodcastClient } from "./api/podcast";
import { AdvertisementClient } from "./api/advertisement";
import { ToyClient } from "./api/toy";
import { WikipediaCache } from "./cache/wikipedia";
import { getSqliteCache } from "./cache/sqlite-store";

let _cache: SimpleCache | null = null;

/** The production server's SQLite key-value store; null in development and tests (no caching). */
export function getCacheKv(): CacheKv | null {
  return getSqliteCache()?.kv ?? null;
}

export function useCache(): SimpleCache {
  _cache ??= new SimpleCache(getCacheKv);
  return _cache;
}

export function useTmdbClient(): TMDBClient {
  return new TMDBClient();
}

export function useTvdbClient(): TVDBClient {
  return new TVDBClient(useCache());
}

export function useIgdbClient(cache?: SimpleCache): IgdbClient {
  return new IgdbClient(cache ?? useCache());
}

export function useOpenLibraryClient(): OpenLibraryClient {
  return new OpenLibraryClient(useCache());
}

export function usePodcastClient(): PodcastClient {
  return new PodcastClient();
}

export function useAdvertisementClient(): AdvertisementClient {
  return new AdvertisementClient();
}

export function useToyClient(): ToyClient {
  return new ToyClient();
}

export function useWikipediaCache(cache?: SimpleCache): WikipediaCache {
  return new WikipediaCache(cache ?? useCache());
}
