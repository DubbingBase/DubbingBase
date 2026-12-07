import { createHash } from "node:crypto";
import { setResponseHeader } from "h3";
import {
  useTmdbClient,
  useIgdbClient,
  useOpenLibraryClient,
  usePodcastClient,
  useAdvertisementClient,
  useToyClient,
} from "../../utils";
import { normalizeString } from "../../utils/normalize";
import { processMedia } from "../../utils/urls/tmdb";
import { useSupabaseAdmin } from "../../utils/db/client";
import { readProperty, searchMediaTypes } from "@app/shared-logic";
import {
  getTmdbLocale,
  orderCharacterHits,
  projectSearchResult,
  rankSearchResults,
  type SearchItem,
} from "../../utils/search-ranking";
import { findCharacters, parseLocaleQuery } from "../../utils/character-identity";
import { getSqliteCache } from "../../utils/cache/sqlite-store";

const ALL_SEARCH_BUDGET_MS = 750;
const searchDeadlineReached = Symbol("search deadline reached");

// Preloads contain provider data only.
const preloadTypes: readonly ("movie" | "tv" | "video_game" | "audiobook" | "podcast")[] = [
  "movie",
  "tv",
  "video_game",
  "audiobook",
  "podcast",
];

function isSearchItem(value: unknown): value is SearchItem {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const isOptionalString = (key: string) => {
    const property = readProperty(value, key);
    return property === undefined || typeof property === "string";
  };
  const isOptionalId = () => {
    const property = readProperty(value, "id");
    return (
      property === undefined ||
      property === null ||
      typeof property === "string" ||
      typeof property === "number"
    );
  };
  const isOptionalNullableString = (key: string) => {
    const property = readProperty(value, key);
    return property === undefined || property === null || typeof property === "string";
  };
  const isOptionalNullableNumber = (key: string) => {
    const property = readProperty(value, key);
    return property === undefined || property === null || typeof property === "number";
  };

  return (
    isOptionalNullableString("title") &&
    isOptionalNullableString("name") &&
    isOptionalNullableString("voice_actor_name") &&
    isOptionalNullableString("firstname") &&
    isOptionalNullableString("lastname") &&
    isOptionalNullableString("release_date") &&
    isOptionalNullableString("first_air_date") &&
    isOptionalString("media_type") &&
    isOptionalId() &&
    isOptionalNullableNumber("popularity") &&
    isOptionalNullableNumber("vote_average") &&
    isOptionalNullableNumber("vote_count") &&
    isOptionalNullableNumber("first_release_date") &&
    isOptionalNullableNumber("tmdb_id") &&
    isOptionalNullableString("profile_picture") &&
    isOptionalNullableString("profile_path")
  );
}

function sanitizeForTextSearch(query: string): string {
  return query.replace(/[&|!():*<>@\\'"]/g, " ").trim();
}

function buildTextSearchQuery(query: string): string {
  const sanitized = sanitizeForTextSearch(query);
  const words = sanitized
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .map((w) => `'${w}'`);
  if (words.length === 0) return "";
  return words.join(" | ");
}

function deduplicateProviderResults(items: SearchItem[]): SearchItem[] {
  const unique = new Map<SearchItem["id"], SearchItem>();
  items.forEach((item, index) => {
    if (item.id != null && !unique.has(item.id)) {
      unique.set(item.id, { ...item, provider_rank: index });
    }
  });
  return [...unique.values()];
}

function mergeSearchResults(items: SearchItem[]): SearchItem[] {
  const uniqueResults = new Map<string, SearchItem>();
  for (const item of items) {
    if (item.id == null) continue;
    const key = `${item.media_type ?? "unknown"}:${item.id}`;
    const previous = uniqueResults.get(key);
    const ranks = [previous?.provider_rank, item.provider_rank].filter(
      (rank): rank is number => typeof rank === "number",
    );
    uniqueResults.set(key, {
      ...previous,
      ...item,
      ...(ranks.length > 0 ? { provider_rank: Math.min(...ranks) } : {}),
    });
  }
  return [...uniqueResults.values()];
}

export default defineEventHandler(async (event) => {
  const startedAt = performance.now();
  let allTimings: Map<string, number> | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  const timedOutSources = new Set<string>();
  try {
    const { query: rawQuery, type: rawType, locale, projection } = getQuery(event);
    const includeCached = projection === "search-page-with-cached";
    const type = searchMediaTypes.find((mediaType) => mediaType === rawType);
    if (rawType !== undefined && rawType !== "all" && !type) {
      throw createError({ statusCode: 400, statusMessage: "Invalid search type" });
    }

    const query = typeof rawQuery === "string" ? rawQuery.trim().slice(0, 100) : undefined;

    if (!query) {
      return includeCached ? { results: [], cached: [] } : [];
    }

    const providerQuery = query;
    const trimmedQuery = normalizeString(query);

    if (!trimmedQuery || providerQuery.length < 2) {
      return includeCached ? { results: [], cached: [] } : [];
    }

    const timings = type ? undefined : new Map<string, number>();
    allTimings = timings;
    const deadlineController = type ? undefined : new AbortController();
    const searchSignal = deadlineController?.signal;
    const deadline = deadlineController
      ? new Promise<typeof searchDeadlineReached>((resolve) => {
          deadlineTimer = setTimeout(
            () => {
              resolve(searchDeadlineReached);
              deadlineController.abort();
            },
            Math.max(0, ALL_SEARCH_BUDGET_MS - (performance.now() - startedAt)),
          );
        })
      : undefined;
    const timeSearch = async <T>(
      source: string,
      search: () => Promise<T>,
      bounded = true,
    ): Promise<T | undefined> => {
      if (!timings) return search();
      const sourceStartedAt = performance.now();
      try {
        const request = search();
        const value = bounded && deadline ? await Promise.race([request, deadline]) : await request;
        if (value === searchDeadlineReached) {
          timedOutSources.add(source);
          return undefined;
        }
        return value;
      } finally {
        timings.set(source, Math.round(performance.now() - sourceStartedAt));
      }
    };

    let successfulTracks = 0;
    const countSuccessfulTrack = (): void => {
      if (!searchSignal?.aborted) successfulTracks += 1;
    };
    const tmdbLocale = getTmdbLocale(locale);
    const searchStore = getSqliteCache()?.search;
    const queryHash = searchStore ? createHash("sha256").update(providerQuery).digest("hex") : "";
    const cacheKey = (track: string): string => `v1:${tmdbLocale}:${track}:${queryHash}`;

    const readSearchCache = (track: string) => {
      try {
        const entry = searchStore?.get(cacheKey(track));
        if (!entry) return null;
        const results: unknown = JSON.parse(entry.value);
        return Array.isArray(results) && results.every(isSearchItem)
          ? { results, expiresAt: entry.expiresAt }
          : null;
      } catch (error) {
        console.warn("Search SQLite read failed:", error);
        return null;
      }
    };

    const writeSearchCache = (track: string, results: SearchItem[]): void => {
      // Some providers return an empty array after a failure. Only store confirmed matches.
      if (!searchStore || results.length === 0 || searchSignal?.aborted) return;
      try {
        searchStore.put(cacheKey(track), JSON.stringify(results));
      } catch (error) {
        console.warn("Search SQLite write failed:", error);
      }
    };

    const searchProvider = async (
      track: string,
      search: () => Promise<SearchItem[]>,
    ): Promise<SearchItem[]> => {
      const cached = readSearchCache(track);
      if (cached) return cached.results;
      const results = await search();
      writeSearchCache(track, results);
      return results;
    };
    const tmdbType =
      type === "voice_actor"
        ? "person" // A matching TMDB person can supply the voice actor's portrait.
        : type === "movie" || type === "tv" || type === "person"
          ? type
          : undefined;

    // 1. TMDB search
    const tmdbSearchPromise = timeSearch(
      "tmdb",
      async () => {
        if (type && !tmdbType) return [];
        try {
          const track = tmdbType ?? "multi";
          const cached = readSearchCache(track);
          let results = cached?.results;
          if (!results) {
            const tmdbClient = useTmdbClient();
            const pages = await Promise.allSettled(
              [1, 2].map((page) =>
                timeSearch(`tmdb-page-${page}`, async () => {
                  const response = tmdbType
                    ? await tmdbClient.searchByType(tmdbType, providerQuery, page, tmdbLocale)
                    : await tmdbClient.searchMulti(providerQuery, page, tmdbLocale, searchSignal);
                  if (!Array.isArray(response.results))
                    throw new Error("Invalid TMDB search results");

                  const items: SearchItem[] = [];
                  for (const item of response.results.filter(isSearchItem)) {
                    const processed = processMedia(
                      tmdbType ? { ...item, media_type: tmdbType } : item,
                    );
                    if (isSearchItem(processed) && processed.id != null) items.push(processed);
                  }
                  return items;
                }),
              ),
            );

            results = [];
            let complete = true;
            for (const [index, page] of pages.entries()) {
              if (page.status === "rejected") {
                complete = false;
                console.error(`TMDB search page ${index + 1} failed:`, page.reason);
                continue;
              }
              if (!page.value) {
                complete = false;
                continue;
              }
              for (const item of page.value)
                results.push({ ...item, provider_rank: results.length });
            }
            if (complete) writeSearchCache(track, results);
            else if (results.length === 0) return [];
          }
          if (type !== "voice_actor") successfulTracks += 1;
          return results;
        } catch (e) {
          console.error("TMDB fetch error:", e);
          return [];
        }
      },
      false,
    );

    // 2. Voice actor DB search. Keep either lookup that has finished at the deadline.
    const voiceActorSearchPromise = timeSearch(
      "voice-actors",
      async () => {
        if (type && type !== "voice_actor") return [];
        let supabase: ReturnType<typeof useSupabaseAdmin>;
        try {
          supabase = useSupabaseAdmin();
        } catch (error) {
          console.error("Voice actor search unavailable:", error);
          return [];
        }
        const searchQuery = buildTextSearchQuery(trimmedQuery);
        const fullText = searchQuery
          ? timeSearch("voice-actors-full-text", async () => {
              try {
                const lookup = supabase
                  .from("voice_actors")
                  .select("*")
                  .textSearch("voice_actor_name", searchQuery)
                  .limit(20);
                if (searchSignal) lookup.abortSignal(searchSignal);
                const { data, error } = await lookup;
                if (error) throw error;
                return data ?? [];
              } catch (error) {
                if (!searchSignal?.aborted)
                  console.error("Voice actor full-text search error:", error);
                return undefined;
              }
            })
          : undefined;
        const partial = timeSearch("voice-actors-partial", async () => {
          try {
            const lookup = supabase
              .from("voice_actors")
              .select("*")
              .or(`firstname.ilike.%${trimmedQuery}%,lastname.ilike.%${trimmedQuery}%`)
              .limit(20);
            if (searchSignal) lookup.abortSignal(searchSignal);
            const { data, error } = await lookup;
            if (error) throw error;
            return data ?? [];
          } catch (error) {
            if (!searchSignal?.aborted) console.error("Voice actor partial search error:", error);
            return undefined;
          }
        });

        const [fullTextResults, partialResults] = await Promise.all([fullText, partial]);
        if (fullTextResults === undefined && partialResults === undefined) return [];
        successfulTracks += 1;

        const results: SearchItem[] = [...(fullTextResults ?? [])];
        const seenIds = new Set(results.map((voiceActor) => voiceActor.id));
        for (const voiceActor of partialResults ?? []) {
          if (seenIds.has(voiceActor.id)) continue;
          results.push(voiceActor);
          seenIds.add(voiceActor.id);
        }
        return results;
      },
      false,
    );

    // 3. IGDB game search
    const igdbSearchPromise = timeSearch("igdb", async () => {
      if (type && type !== "video_game") return [];
      try {
        const results = await searchProvider("video_game", async () => {
          const games = await useIgdbClient().searchGames(providerQuery, searchSignal);
          return deduplicateProviderResults(
            games.map((game) => ({
              ...game,
              media_type: "video_game",
              cover: game.cover ? { image_id: game.cover.image_id } : undefined,
              popularity: Math.sqrt((game.rating_count ?? 0) + 1) * 10,
              vote_average: (game.rating ?? 0) / 10,
              vote_count: game.rating_count ?? 0,
            })),
          );
        });
        countSuccessfulTrack();
        return results;
      } catch (e) {
        if (!searchSignal?.aborted) console.error("IGDB search error:", e);
        return [];
      }
    });

    // 4. OpenLibrary audiobook search
    const openLibrarySearchPromise = timeSearch("open-library", async () => {
      if (type && type !== "audiobook") return [];
      try {
        const results = await searchProvider("audiobook", async () => {
          const books = await useOpenLibraryClient().searchBooks(providerQuery, searchSignal);
          return deduplicateProviderResults(
            books.map((book) => ({
              ...book,
              poster_path: book.cover_url,
              media_type: "audiobook",
            })),
          );
        });
        countSuccessfulTrack();
        return results;
      } catch (e) {
        if (!searchSignal?.aborted) console.error("OpenLibrary search error:", e);
        return [];
      }
    });

    // 5. iTunes Podcast search
    const podcastSearchPromise = timeSearch("itunes", async () => {
      if (type && type !== "podcast") return [];
      try {
        const results = await searchProvider("podcast", async () => {
          const podcasts = await usePodcastClient().searchPodcasts(
            providerQuery,
            undefined,
            searchSignal,
          );
          return deduplicateProviderResults(
            podcasts.map((p) => ({
              ...p,
              poster_path: p.cover_url,
              media_type: "podcast",
            })),
          );
        });
        countSuccessfulTrack();
        return results;
      } catch (e) {
        if (!searchSignal?.aborted) console.error("Podcast search error:", e);
        return [];
      }
    });

    // 6. Advertisement search
    const adSearchPromise = timeSearch("advertisements", async () => {
      if (type && type !== "advertisement") return [];
      try {
        const ads = await useAdvertisementClient().searchAdvertisements(
          providerQuery,
          undefined,
          searchSignal,
        );
        countSuccessfulTrack();
        return ads.map((ad) => ({
          ...ad,
          media_type: "advertisement" as const,
        }));
      } catch (e) {
        if (!searchSignal?.aborted) console.error("Advertisement search error:", e);
        return [];
      }
    });

    // 7. Toy search
    const toySearchPromise = timeSearch("toys", async () => {
      if (type && type !== "toy") return [];
      try {
        const toys = await useToyClient().searchToys(providerQuery, undefined, searchSignal);
        countSuccessfulTrack();
        return toys.map((toy) => ({
          ...toy,
          media_type: "toy" as const,
        }));
      } catch (e) {
        if (!searchSignal?.aborted) console.error("Toy search error:", e);
        return [];
      }
    });

    // 8. DubbingBase characters (a name or a label in the visitor's locale), read only from our database
    const characterSearchPromise = timeSearch("characters", async () => {
      if (type && type !== "character") return [];
      try {
        const hits = await findCharacters(
          useSupabaseAdmin(),
          providerQuery,
          parseLocaleQuery(locale),
          20,
          searchSignal,
        );
        countSuccessfulTrack();
        return orderCharacterHits(hits, providerQuery);
      } catch (e) {
        if (!searchSignal?.aborted) console.error("Character search error:", e);
        return [];
      }
    });

    // Execute all tracks concurrently
    const [
      tmdbResults = [],
      dbVoiceActorResults = [],
      igdbResults = [],
      openLibraryResults = [],
      podcastResults = [],
      adResults = [],
      toyResults = [],
      characterResults = [],
    ] = await Promise.all([
      tmdbSearchPromise,
      voiceActorSearchPromise,
      igdbSearchPromise,
      openLibrarySearchPromise,
      podcastSearchPromise,
      adSearchPromise,
      toySearchPromise,
      characterSearchPromise,
    ]);

    const timedOut = timedOutSources.size > 0;
    if (successfulTracks === 0 && !(includeCached && timedOut)) {
      throw createError({
        statusCode: 503,
        statusMessage: "Search providers unavailable",
      });
    }

    let resp = [...tmdbResults, ...igdbResults, ...openLibraryResults, ...podcastResults];

    // Deduplicate Advertisements
    adResults.forEach((ad, index) => resp.push({ ...ad, provider_rank: index }));

    // Deduplicate Toys
    toyResults.forEach((toy, index) => resp.push({ ...toy, provider_rank: index }));

    // Characters are DubbingBase rows keyed by id; the number of titles only breaks ties.
    characterResults.forEach((character, index) =>
      resp.push({
        id: character.id,
        name: character.name,
        media_type: "character",
        popularity: character.roleCount,
        provider_rank: index,
      }),
    );

    const voiceActorResults = [...dbVoiceActorResults];

    // 5. Merge voice actors with TMDB entities
    if (voiceActorResults.length > 0) {
      const respMap = new Map<string, SearchItem>();
      resp.forEach((item) => {
        if (item && item.id != null) {
          const key = `${item.media_type ?? "unknown"}:${item.id}`;
          respMap.set(key, item);
        }
      });

      voiceActorResults.forEach((voiceActor, index) => {
        const vaKey = `voice_actor:${voiceActor.id}`;
        if (voiceActor.tmdb_id != null) {
          const tmdbKey = `person:${voiceActor.tmdb_id}`;
          const person = respMap.get(tmdbKey);
          if (person) {
            respMap.delete(tmdbKey);
            respMap.set(vaKey, {
              ...voiceActor,
              provider_rank: Math.min(index, person.provider_rank ?? index),
              actor: person,
              profile_path: voiceActor.profile_picture ? undefined : person.profile_path,
              popularity: person.popularity ?? 50,
              media_type: "voice_actor",
            });
          } else {
            respMap.set(vaKey, {
              ...voiceActor,
              provider_rank: index,
              media_type: "voice_actor",
              popularity: 50,
              known_for_department: "Dubbing",
            });
          }
        } else {
          respMap.set(vaKey, {
            ...voiceActor,
            provider_rank: index,
            media_type: "voice_actor",
            popularity: 30,
            known_for_department: "Dubbing",
          });
        }
      });

      resp = Array.from(respMap.values());
    }

    // Merge the providers' own orders with weighted Reciprocal Rank Fusion.
    const scopedResults = type ? resp.filter((item) => item.media_type === type) : resp;
    const results = rankSearchResults(mergeSearchResults(scopedResults));
    if (includeCached) {
      const cached = preloadTypes.flatMap((cachedType) => {
        const entry = readSearchCache(cachedType);
        const maxAgeMs = entry ? entry.expiresAt - Date.now() : 0;
        if (!entry || maxAgeMs <= 0) return [];
        return [
          {
            type: cachedType,
            maxAgeMs,
            results: rankSearchResults(mergeSearchResults(entry.results)).map(projectSearchResult),
          },
        ];
      });
      return {
        results: results.map(projectSearchResult),
        cached,
        ...(timedOut ? { timedOut: true } : {}),
      };
    }
    return projection === "search-page" ? results.map(projectSearchResult) : results;
  } catch (error) {
    console.error("Error in search function:", error);
    if (typeof error === "object" && error !== null && "statusCode" in error) {
      throw error;
    }
    throw createError({ statusCode: 500, message: "Internal server error" });
  } finally {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    if (allTimings) {
      allTimings.set("total", Math.round(performance.now() - startedAt));
      setResponseHeader(
        event,
        "Server-Timing",
        [...allTimings].map(([source, duration]) => `${source};dur=${duration}`).join(", "),
      );
      if (!import.meta.dev && Math.random() < 0.05) {
        console.info(
          "search_all_timing",
          JSON.stringify({ ...Object.fromEntries(allTimings), timedOut: [...timedOutSources] }),
        );
      }
    }
  }
});
