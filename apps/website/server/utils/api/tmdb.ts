import { readProperty } from "@app/shared-logic";
import { isRetryableMediaRequestStatus } from "../retryable-request";
import { edgeCache, recallStale, rememberStale, type EdgeCacheInit } from "../cache/edge";
import { PROVIDER_CACHE_HEADER } from "../cache/edge-fetch";

const TMDB_MAX_RETRY_DELAY_MS = 1000;
const HOUR = 60 * 60;
// How long the last good copy is kept for answering during a provider outage.
const STALE_TTL_SECONDS = 7 * 24 * HOUR;

/** Failures worth answering from a stale copy; a 404 or invalid key is never masked. */
function isOutage(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (!(error instanceof Error)) return false;
  if (error.name === "TimeoutError" || error.name === "AbortError") return true;
  return /^TMDB API error: (408|425|429|5\d\d)$/.test(error.message);
}

/**
 * Lifetime (seconds) for a TMDB endpoint in the server's HTTP-style provider cache,
 * or 0 to bypass it. It absorbs repeated identical calls (actor pages,
 * voice-actor fan-out). Searches and trending lists stay uncached.
 */
export function tmdbEdgeCacheTtl(endpoint: string): number {
  if (endpoint.startsWith("search/") || endpoint.startsWith("trending/")) return 0;
  if (endpoint.startsWith("person/")) return 6 * HOUR;
  return 24 * HOUR;
}

function retryDelayMs(response: Response | null): number {
  const retryAfter = Number(response?.headers.get("retry-after"));
  const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 300;
  return Math.min(seconds, TMDB_MAX_RETRY_DELAY_MS);
}
type TmdbResponse = Record<string, unknown> & { cast?: unknown[] };

function isTmdbResponse(value: unknown): value is TmdbResponse {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const cast = readProperty(value, "cast");
  return cast === undefined || Array.isArray(cast);
}

export class TMDBClient {
  private apiKey: string;
  private baseUrl: string;

  constructor() {
    const config = useRuntimeConfig();
    this.apiKey = typeof config.tmdbApiKey === "string" ? config.tmdbApiKey : "";
    this.baseUrl = "https://api.themoviedb.org/3";
  }

  async get(
    endpoint: string,
    params?: Record<string, string>,
    language?: string,
    signal?: AbortSignal,
  ): Promise<TmdbResponse> {
    const url = new URL(`${this.baseUrl}/${endpoint}`);
    const preferredLang = ((language || "fr-FR").split(",")[0] || "fr-FR").trim();
    url.searchParams.set("language", preferredLang);

    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        url.searchParams.set(key, value);
      });
    }

    const init: RequestInit & EdgeCacheInit = {
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: "application/json",
        ...(language ? { "Accept-Language": language } : {}),
      },
      ...edgeCache(tmdbEdgeCacheTtl(endpoint)),
    };

    try {
      // One short retry on 5xx. A 429 is not retried here: the shared pause (provider-backoff)
      // holds every call to TMDB for its Retry-After, so a retry would either be refused or add
      // load while TMDB is limiting us. A timeout is not retried: TMDB is slow, and a second 5 s
      // wait only doubles the calls and the time the request holds the process during an outage.
      let response: Response | null = null;
      let attempts = 0;
      const maxAttempts = signal ? 1 : 2;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        attempts = attempt;
        response = await fetch(url.toString(), {
          ...init,
          signal: signal ?? AbortSignal.timeout(5000),
        });
        if (
          response.ok ||
          response.status === 429 ||
          !isRetryableMediaRequestStatus(response.status) ||
          attempt === maxAttempts
        )
          break;
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs(response)));
      }
      if (!response) throw new Error(`TMDB API error: no response for ${endpoint}`);

      // One line per cacheable call, to measure the hit rate: group by `cache` (HIT or none).
      if (tmdbEdgeCacheTtl(endpoint) > 0) {
        console.info(
          "[TMDB] edge",
          JSON.stringify({
            kind: endpoint.split("/")[0],
            // The route without ids, plus what is appended, to see which calls a page makes.
            route: `${endpoint.replace(/\d+/g, ":id")}${params?.append_to_response ? `?${params.append_to_response}` : ""}`,
            cache: response.headers.get(PROVIDER_CACHE_HEADER) ?? "none",
            status: response.status,
            attempts,
          }),
        );
      }

      if (!response.ok) {
        throw new Error(`TMDB API error: ${response.status}`);
      }

      // Read the body once: the fallback copy below stores this text as is instead of
      // serializing the parsed payload again (a media page with credits is about 60 KB).
      const text = await response.text();
      const data: unknown = JSON.parse(text);
      if (!isTmdbResponse(data)) {
        throw new Error(`TMDB API returned an invalid response for ${endpoint}`);
      }
      // A cache HIT already means a recent copy exists; keep the long-lived
      // fallback only when this call actually reached TMDB.
      if (tmdbEdgeCacheTtl(endpoint) > 0 && response.headers.get(PROVIDER_CACHE_HEADER) !== "HIT") {
        await rememberStale(url.toString(), text, STALE_TTL_SECONDS);
      }
      return data;
    } catch (e: unknown) {
      if (signal?.aborted) throw e;
      if (tmdbEdgeCacheTtl(endpoint) > 0 && isOutage(e)) {
        const stale = await recallStale(url.toString());
        const staleData: unknown = stale ? await stale.json().catch(() => null) : null;
        if (isTmdbResponse(staleData)) {
          console.warn(`[TMDB] Served a stale copy during an outage: ${endpoint.split("/")[0]}`);
          return staleData;
        }
      }
      if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
        console.warn(`[TMDB] Request timed out for ${endpoint}`);
        throw new Error(`TMDB API timeout: ${endpoint}`);
      }
      throw e;
    }
  }

  async getMediaWithCredits(
    contentType: "movie" | "tv",
    id: number,
    language?: string,
    options: { includeExternalIds?: boolean } = {},
  ) {
    return this.get(
      `${contentType}/${id}`,
      {
        append_to_response:
          options.includeExternalIds === false ? "credits" : "credits,external_ids",
      },
      language,
    );
  }

  async getMediaDetails(contentType: "movie" | "tv", id: number, language?: string) {
    return this.get(`${contentType}/${id}`, { append_to_response: "external_ids" }, language);
  }

  async getSeasonWithCredits(seriesId: number, seasonNumber: number, language?: string) {
    return this.get(
      `tv/${seriesId}/season/${seasonNumber}`,
      { append_to_response: "credits,external_ids" },
      language,
    );
  }

  async getSeason(seriesId: number, seasonNumber: number, language?: string) {
    return this.get(`tv/${seriesId}/season/${seasonNumber}`, undefined, language);
  }

  async getEpisodeWithCredits(
    seriesId: number,
    seasonNumber: number,
    episodeNumber: number,
    language?: string,
    options: { includeExternalIds?: boolean } = {},
  ) {
    return this.get(
      `tv/${seriesId}/season/${seasonNumber}/episode/${episodeNumber}`,
      {
        append_to_response:
          options.includeExternalIds === false ? "credits" : "credits,external_ids",
      },
      language,
    );
  }

  async fetchMediaDetails(contentId: number, contentType: string, language?: string) {
    return this.get(
      `${contentType}/${contentId}`,
      { append_to_response: "credits,external_ids" },
      language,
    );
  }

  async fetchMediaSummary(contentId: number, contentType: string, language?: string) {
    return this.get(`${contentType}/${contentId}`, undefined, language);
  }

  /**
   * The summary of a film or show with its cast in the same request: a show's aggregate credits
   * carry the per-role credit ids that DubbingBase roles reference.
   */
  async getMediaSummaryWithCast(contentType: "movie" | "tv", id: number, language?: string) {
    return this.get(
      `${contentType}/${id}`,
      { append_to_response: contentType === "tv" ? "aggregate_credits" : "credits" },
      language,
    );
  }

  async fetchMediaCredits(
    mediaType: "movie" | "tv",
    mediaId: number,
    language = "fr-FR",
  ): Promise<{ cast?: unknown[] }> {
    const endpoint = mediaType === "tv" ? "aggregate_credits" : "credits";
    const langStr = (language.split(",")[0] || "fr-FR").trim();
    return this.get(`${mediaType}/${mediaId}/${endpoint}`, undefined, langStr);
  }

  async getPersonWithCredits(personId: number, language?: string) {
    return this.get(
      `person/${personId}`,
      { append_to_response: "tv_credits,movie_credits,external_ids" },
      language,
    );
  }

  async getTrending(mediaType: "movie" | "tv", timeWindow: "day" | "week", language = "en-US") {
    return this.get(`trending/${mediaType}/${timeWindow}`, undefined, language);
  }

  async searchMulti(query: string, page = 1, language = "fr-FR", signal?: AbortSignal) {
    return this.get("search/multi", { query, page: String(page) }, language, signal);
  }

  async searchByType(
    type: "movie" | "tv" | "person",
    query: string,
    page: number,
    language: string,
  ) {
    return this.get(`search/${type}`, { query, page: String(page) }, language);
  }

  async getCollection(collectionId: number) {
    return this.get(`collection/${collectionId}`);
  }
}
