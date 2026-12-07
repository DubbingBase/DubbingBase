import { SimpleCache, createCacheNamespace } from "../cache";
import {
  DEFAULT_LANGUAGE,
  isRecord,
  readProperty,
  type IgdbCharacter,
  type IgdbGame,
} from "@app/shared-logic";
import { fetchWithEdgePostCache } from "../cache/edge";
import { hashCacheValue } from "../cache/constants";
import {
  createMediaResponseError,
  fetchMediaRequest,
  RetryableMediaRequestError,
} from "../retryable-request";

// Game metadata and characters change rarely: 30 days absorbs repeat lookups without any KV write.
const IGDB_EDGE_TTL = 30 * 24 * 60 * 60;

interface IgdbCachedToken {
  accessToken: string;
  expiresAt: number;
}

const igdbTokenNamespace = createCacheNamespace<IgdbCachedToken>();

export interface IgdbTrendingGamesResult {
  games: IgdbGame[];
  degraded: boolean;
}

export interface IgdbPopularityPrimitive {
  id: number;
  game_id: number;
  popularity_type: number;
  value: number;
}

function debugLog(message: string, data?: unknown) {
  console.log(`[IGDB] ${message}`, data ? JSON.stringify(data, null, 2) : "");
}

interface IgdbGameLocalization {
  game: number;
  // IGDB omits unset fields, and many localization rows carry only a region or cover.
  name?: string;
  region?: { identifier?: string };
}

/**
 * An IGDB row guard: IGDB always returns a numeric `id` and the queries always request `name`.
 * A present `cover` must carry an `image_id`, since it is used to build the image URL.
 */
export function isIgdbGame(value: unknown): value is IgdbGame {
  if (!isRecord(value) || typeof value.id !== "number" || typeof value.name !== "string") {
    return false;
  }
  return (
    value.cover === undefined || (isRecord(value.cover) && typeof value.cover.image_id === "string")
  );
}

export function isIgdbCharacter(value: unknown): value is IgdbCharacter {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.name === "string" &&
    (value.url === undefined || typeof value.url === "string")
  );
}

function isIgdbPopularityPrimitive(value: unknown): value is IgdbPopularityPrimitive {
  return (
    isRecord(value) &&
    typeof value.game_id === "number" &&
    typeof value.popularity_type === "number" &&
    typeof value.value === "number"
  );
}

function isIgdbGameLocalization(value: unknown): value is IgdbGameLocalization {
  return (
    isRecord(value) &&
    typeof value.game === "number" &&
    (value.name === undefined || typeof value.name === "string")
  );
}

export class IgdbClient {
  private clientId: string;
  private clientSecret: string;
  private baseUrl: string;
  private tokenUrl: string;
  private cache: SimpleCache;
  private token: string | null = null;
  private tokenExpiry: Date | null = null;

  constructor(cache: SimpleCache) {
    const config = useRuntimeConfig();
    this.clientId = String(config.igdbClientId || "");
    this.clientSecret = String(config.igdbClientSecret || "");
    this.baseUrl = "https://api.igdb.com/v4";
    this.tokenUrl = "https://id.twitch.tv/oauth2/token";
    this.cache = cache;
  }

  private async authenticate(): Promise<string> {
    if (this.token && this.tokenExpiry && new Date() < this.tokenExpiry) {
      return this.token;
    }

    const fetchToken = async (): Promise<IgdbCachedToken> => {
      debugLog("Fetching new Twitch OAuth2 token for IGDB");
      const params = new URLSearchParams();
      params.append("client_id", this.clientId);
      params.append("client_secret", this.clientSecret);
      params.append("grant_type", "client_credentials");

      const response = await fetchMediaRequest(this.tokenUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params,
        signal: AbortSignal.timeout(10000),
      });

      if (!response.ok) {
        throw createMediaResponseError("Twitch OAuth2", response);
      }

      const tokenData: unknown = await response.json();
      const accessToken =
        typeof tokenData === "object" && tokenData !== null
          ? readProperty(tokenData, "access_token")
          : undefined;
      const expiresIn =
        typeof tokenData === "object" && tokenData !== null
          ? readProperty(tokenData, "expires_in")
          : undefined;

      if (
        typeof accessToken !== "string" ||
        accessToken.trim().length === 0 ||
        typeof expiresIn !== "number" ||
        !Number.isFinite(expiresIn) ||
        expiresIn <= 0
      ) {
        throw new Error("Invalid Twitch OAuth token response");
      }

      return {
        accessToken: accessToken.trim(),
        expiresAt: Date.now() + Math.max(expiresIn - 3600, 3600) * 1000,
      };
    };

    const getCachedToken = () =>
      this.cache.getOrFetch(igdbTokenNamespace, "igdb:auth_token", fetchToken, {
        ttl: "STABLE",
        cachePolicy: "persistent",
      });

    let result = await getCachedToken();

    // Older KV entries contain only the token string, so they have no reliable
    // expiry. Discard them, along with expired entries, and fetch a fresh token.
    if (
      typeof result !== "object" ||
      result === null ||
      typeof result.accessToken !== "string" ||
      result.accessToken.trim().length === 0 ||
      typeof result.expiresAt !== "number" ||
      !Number.isFinite(result.expiresAt) ||
      result.expiresAt <= Date.now()
    ) {
      await this.cache.del("igdb:auth_token");
      result = await getCachedToken();
      if (
        typeof result !== "object" ||
        result === null ||
        typeof result.accessToken !== "string" ||
        result.accessToken.trim().length === 0 ||
        typeof result.expiresAt !== "number" ||
        !Number.isFinite(result.expiresAt) ||
        result.expiresAt <= Date.now()
      ) {
        // Bound recovery if KV cannot remove the stale value.
        result = await fetchToken();
      }
    }

    this.token = result.accessToken;
    this.tokenExpiry = new Date(result.expiresAt);
    return result.accessToken;
  }

  async query<T>(
    endpoint: string,
    body: string,
    isRow: (value: unknown) => value is T,
    // Only stable lookups opt in; searches and trending queries are never cached.
    options: { edgeTtl?: number; signal?: AbortSignal } = {},
  ): Promise<T[]> {
    let token = await this.authenticate();

    try {
      options.signal?.throwIfAborted();
      let response = await fetchWithEdgePostCache(
        `igdb:${endpoint}:${hashCacheValue(body)}`,
        options.edgeTtl ?? 0,
        () =>
          fetchMediaRequest(`${this.baseUrl}/${endpoint}`, {
            method: "POST",
            headers: {
              "Client-ID": this.clientId,
              Authorization: `Bearer ${token}`,
              Accept: "application/json",
              "Content-Type": "text/plain",
            },
            body,
            signal: options.signal ?? AbortSignal.timeout(8000),
          }),
      );

      if (response.status === 401) {
        options.signal?.throwIfAborted();
        debugLog(`IGDB 401 on /${endpoint}. Retrying.`);
        this.token = null;
        this.tokenExpiry = null;
        // A 401 means the credential itself is stale; evict only this token
        // so authenticate() obtains a replacement before retrying the request.
        await this.cache.del("igdb:auth_token");
        token = await this.authenticate();
        options.signal?.throwIfAborted();

        response = await fetchMediaRequest(`${this.baseUrl}/${endpoint}`, {
          method: "POST",
          headers: {
            "Client-ID": this.clientId,
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            "Content-Type": "text/plain",
          },
          body,
          signal: options.signal ?? AbortSignal.timeout(8000),
        });
      }

      if (!response.ok) {
        throw createMediaResponseError("IGDB", response);
      }

      const result: unknown = await response.json();
      if (!Array.isArray(result) || !result.every(isRow)) {
        throw new Error(`Invalid IGDB response: /${endpoint}`);
      }
      return result;
    } catch (error: unknown) {
      if (
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError")
      ) {
        throw new RetryableMediaRequestError(`IGDB API timeout: /${endpoint}`, {
          cause: error,
        });
      }
      throw error;
    }
  }

  async getGame(id: number, pageProjection = false): Promise<IgdbGame | null> {
    const pageFields = `id, name, slug, summary, rating, rating_count, game_type, first_release_date,
       themes.id,
       cover.image_id,
       artworks.image_id,
       screenshots.image_id,
       genres.id, genres.name,
       platforms.id, platforms.name,
       involved_companies.id, involved_companies.company.id, involved_companies.company.name,
       involved_companies.developer, involved_companies.publisher;`;
    const results = await this.query(
      "games",
      pageProjection
        ? `fields ${pageFields}
       where id = ${id};`
        : `fields id, name, slug, summary, rating, rating_count, first_release_date,
       cover.image_id,
       artworks.image_id,
       screenshots.image_id,
       genres.name,
       platforms.name, platforms.slug,
       involved_companies.company.name, involved_companies.developer, involved_companies.publisher,
       external_games.uid, external_games.category,
       websites.url, websites.category;
       where id = ${id};`,
      isIgdbGame,
      { edgeTtl: IGDB_EDGE_TTL },
    );
    return results[0] ?? null;
  }

  /** Search full games only: main games, remakes and remasters (no DLC, bundles, packs, ports). */
  async searchGames(queryText: string, signal?: AbortSignal): Promise<IgdbGame[]> {
    const escapedQuery = queryText.replace(/"/g, '\\"');
    const results = await this.query(
      "games",
      `search "${escapedQuery}";
       fields id, name, summary, rating, rating_count, first_release_date,
              cover.image_id, genres.name, platforms.name;
       where version_parent = null & game_type = (0, 8, 9);
       limit 10;`,
      isIgdbGame,
      { signal },
    );

    return results;
  }

  async getGameCharacters(gameId: number, pageProjection = false): Promise<IgdbCharacter[]> {
    const pageSize = 500;
    const maxPages = 5;
    const characters: IgdbCharacter[] = [];
    const characterIds = new Set<number>();
    let offset = 0;

    for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
      if (pageNumber > 0) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      const page = await this.query(
        "characters",
        `fields ${pageProjection ? "id, name, url, mug_shot.image_id" : "id, name, url, description, species, gender, mug_shot.image_id, games"};
         where games = (${gameId});
         sort id asc;
         limit ${pageSize};
         offset ${offset};`,
        isIgdbCharacter,
        { edgeTtl: IGDB_EDGE_TTL },
      );
      for (const character of page) {
        if (!characterIds.has(character.id)) {
          characterIds.add(character.id);
          characters.push(character);
        }
      }
      if (page.length < pageSize) return characters;
      offset += pageSize;
    }

    throw new Error(`IGDB returned at least ${pageSize * maxPages} characters for game ${gameId}`);
  }

  async getTrendingGames(
    limit = 20,
    language = DEFAULT_LANGUAGE,
  ): Promise<IgdbTrendingGamesResult> {
    const primitives = await this.query(
      "popularity_primitives",
      `fields game_id, value, popularity_type;
       where popularity_type = (1, 2);
       sort value desc;
       limit 100;`,
      isIgdbPopularityPrimitive,
    );

    const scoreMap = new Map<number, number>();
    for (const p of primitives) {
      const weight = p.popularity_type === 1 ? 0.6 : 0.4;
      const current = scoreMap.get(p.game_id) ?? 0;
      scoreMap.set(p.game_id, current + p.value * weight);
    }

    const topIds = [...scoreMap.entries()]
      .sort(([, a], [, b]) => b - a)
      .slice(0, limit)
      .map(([id]) => id);

    if (topIds.length === 0) return { games: [], degraded: false };

    const gamesRequest = this.query(
      "games",
      `fields id, name, summary, rating, first_release_date,
              cover.image_id, genres.name, platforms.name;
       where id = (${topIds.join(",")}) & (themes != (42) | themes = null);
      limit ${limit};`,
      isIgdbGame,
    );

    const localizationsRequest = this.query(
      "game_localizations",
      `fields game, name, region.identifier;
       where game = (${topIds.join(",")});
       limit ${Math.max(topIds.length * 10, 100)};`,
      isIgdbGameLocalization,
    ).then(
      (localizations) => ({ localizations }),
      (error: unknown) => ({ error }),
    );

    const games = await gamesRequest;
    if (games.length === 0) return { games, degraded: false };

    const localizationResult = await localizationsRequest;
    if ("error" in localizationResult) {
      console.warn(
        "[IGDB] Game localization lookup failed; returning base names",
        localizationResult.error,
      );
      return { games, degraded: true };
    }

    const { localizations } = localizationResult;
    const localizedNames = new Map<number, string>();
    for (const localization of localizations) {
      if (
        localization.name &&
        localization.region?.identifier === language &&
        !localizedNames.has(localization.game)
      ) {
        localizedNames.set(localization.game, localization.name);
      }
    }
    const localizedGames = games.map((game) => ({
      ...game,
      name: localizedNames.get(game.id) ?? game.name,
    }));

    return { games: localizedGames, degraded: false };
  }
}
