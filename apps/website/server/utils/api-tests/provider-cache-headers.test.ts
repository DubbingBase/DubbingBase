import {
  createApp,
  createError,
  defineEventHandler,
  getQuery,
  toWebHandler,
  type EventHandler,
} from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { applyCachePolicy, applyDefaultCachePolicy } from "../cache/response-policy";
import { SimpleCache } from "../cache";
import { IgdbClient } from "../api/igdb";
import {
  getCloudflareCacheControl,
  getPublicCacheControl,
  NO_STORE_CACHE_CONTROL,
} from "../cache/http";

const routeMocks = vi.hoisted(() => ({
  catalogRpc: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  getToy: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  getTrending: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  getTrendingGames: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  fetchMediaCredits: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}));

vi.mock("../index", () => ({
  useTmdbClient: () => ({
    getTrending: routeMocks.getTrending,
    fetchMediaCredits: routeMocks.fetchMediaCredits,
  }),
  useIgdbClient: () => ({ getTrendingGames: routeMocks.getTrendingGames }),
  useToyClient: () => ({ getToy: routeMocks.getToy }),
}));

vi.mock("../db/client", () => ({
  useSupabaseAdmin: () => ({ rpc: routeMocks.catalogRpc }),
}));

let catalogHandler: EventHandler;
let trendingMoviesHandler: EventHandler;
let trendingShowsHandler: EventHandler;
let getTrendingGamesResponse: typeof import("../../api/trending/games.get").getTrendingGamesResponse;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("getQuery", getQuery);
  catalogHandler = (await import("../../api/media-catalog.get")).default;
  trendingMoviesHandler = (await import("../../api/trending/movies.get")).default;
  trendingShowsHandler = (await import("../../api/trending/shows.get")).default;
  getTrendingGamesResponse = (await import("../../api/trending/games.get"))
    .getTrendingGamesResponse;
});

beforeEach(() => {
  vi.clearAllMocks();
});

afterAll(() => vi.unstubAllGlobals());

async function request(handler: EventHandler, path = "/api/test"): Promise<Response> {
  const app = createApp({
    onRequest: applyDefaultCachePolicy,
    onBeforeResponse: (event) => applyCachePolicy(event, { isDev: false }),
  });
  app.use(
    "/",
    defineEventHandler((event) => handler(event)),
  );
  return toWebHandler(app)(new Request(`http://localhost${path}`));
}

async function requestTrendingGames(
  config: {
    igdbClientId?: string;
    igdbClientSecret?: string;
  },
  getTrendingGames = routeMocks.getTrendingGames,
): Promise<Response> {
  const app = createApp({
    onRequest: applyDefaultCachePolicy,
    onBeforeResponse: (event) => applyCachePolicy(event, { isDev: false }),
  });
  app.use(
    "/",
    defineEventHandler((event) =>
      getTrendingGamesResponse(event, "fr-FR", config, {
        getTrendingGames,
      }),
    ),
  );
  return toWebHandler(app)(new Request("http://localhost/api/test"));
}

function expectNoStore(response: Response): void {
  expect(response.headers.get("cache-control")).toBe(NO_STORE_CACHE_CONTROL);
  expect(response.headers.has("cloudflare-cdn-cache-control")).toBe(false);
}

function expectDiscoveryCache(response: Response): void {
  expect(response.headers.get("cache-control")).toBe(getPublicCacheControl("discovery"));
  expect(response.headers.get("cloudflare-cdn-cache-control")).toBe(
    getCloudflareCacheControl("discovery"),
  );
}

describe("provider-only endpoint response caching", () => {
  it.each(["movies", "shows"])("caches successful trending %s responses", async (name) => {
    routeMocks.getTrending.mockResolvedValue({
      results: [{ id: 1, adult: false, backdrop_path: null, poster_path: null }],
    });

    const handler = name === "movies" ? trendingMoviesHandler : trendingShowsHandler;
    const response = await request(handler, "/api/test?lang=fr-FR");

    expect(response.status).toBe(200);
    expectDiscoveryCache(response);
  });

  it("projects movie card fields only when requested", async () => {
    routeMocks.getTrending.mockResolvedValue({
      page: 1,
      total_pages: 1,
      total_results: 1,
      results: [
        {
          id: 1,
          title: "Fixture movie",
          adult: false,
          poster_path: "/poster.jpg",
          backdrop_path: "/backdrop.jpg",
          overview: "Full movie overview",
        },
      ],
    });

    const fullResponse = await request(trendingMoviesHandler, "/api/test?lang=fr-FR");
    const projectedResponse = await request(
      trendingMoviesHandler,
      "/api/test?lang=fr-FR&projection=card",
    );

    await expect(fullResponse.json()).resolves.toMatchObject({
      results: [
        {
          id: 1,
          title: "Fixture movie",
          overview: "Full movie overview",
          poster_path: "/poster.jpg",
          backdrop_path: "/backdrop.jpg",
        },
      ],
    });
    const projected = await projectedResponse.json();
    expect(projected).toMatchObject({
      page: 1,
      total_pages: 1,
      total_results: 1,
    });
    expect(projected.results).toEqual([
      {
        id: 1,
        title: "Fixture movie",
        poster_path: "/poster.jpg",
      },
    ]);
    expectDiscoveryCache(projectedResponse);
  });

  it.each(["movies", "shows"])(
    "preserves null and omitted trending %s poster paths",
    async (name) => {
      routeMocks.getTrending.mockResolvedValue({
        results: [{ id: 1, poster_path: null }, { id: 2 }],
      });

      const handler = name === "movies" ? trendingMoviesHandler : trendingShowsHandler;
      const response = await request(handler, "/api/test?lang=fr-FR&projection=card");
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        results: [{ id: 1, poster_path: null }, { id: 2 }],
      });
    },
  );

  it.each(["movies", "shows"])("keeps malformed trending %s fallback no-store", async (name) => {
    routeMocks.getTrending.mockResolvedValue({ results: "invalid" });

    const handler = name === "movies" ? trendingMoviesHandler : trendingShowsHandler;
    const response = await request(handler, "/api/test?lang=fr-FR");

    expect(response.status).toBe(200);
    expectNoStore(response);
    await expect(response.json()).resolves.toMatchObject({ results: [] });
  });

  it.each(["movies", "shows"])("keeps invalid trending %s items no-store", async (name) => {
    routeMocks.getTrending.mockResolvedValue({
      results: [{ id: "invalid" }],
    });

    const handler = name === "movies" ? trendingMoviesHandler : trendingShowsHandler;
    const response = await request(handler, "/api/test?lang=fr-FR");

    expect(response.status).toBe(200);
    expectNoStore(response);
    await expect(response.json()).resolves.toMatchObject({ results: [] });
  });

  it("keeps unsupported trending languages no-store", async () => {
    const response = await request(trendingMoviesHandler, "/api/test?lang=zz-ZZ");

    expect(response.status).toBe(400);
    expectNoStore(response);
    expect(routeMocks.getTrending).not.toHaveBeenCalled();
  });

  it.each(["movies", "shows"])("keeps failed trending %s requests no-store", async (name) => {
    routeMocks.getTrending.mockRejectedValue(new Error("provider failed"));

    const handler = name === "movies" ? trendingMoviesHandler : trendingShowsHandler;
    const response = await request(handler, "/api/test?lang=fr-FR");

    expect(response.status).toBe(500);
    expectNoStore(response);
  });

  it("keeps the missing-credentials games fallback no-store", async () => {
    const response = await requestTrendingGames({
      igdbClientId: "",
      igdbClientSecret: "",
    });

    expect(response.status).toBe(200);
    expectNoStore(response);
    await expect(response.json()).resolves.toEqual([]);
  });

  it("caches successful trending games and keeps provider failures no-store", async () => {
    const config = {
      igdbClientId: "client",
      igdbClientSecret: "secret",
    };
    routeMocks.getTrendingGames.mockResolvedValue({
      games: [],
      degraded: false,
    });

    const success = await requestTrendingGames(config);
    expect(routeMocks.getTrendingGames).toHaveBeenCalledTimes(1);
    expectDiscoveryCache(success);

    routeMocks.getTrendingGames.mockRejectedValue(new Error("provider failed"));
    const failure = await requestTrendingGames(config);
    expect(failure.status).toBe(200);
    expectNoStore(failure);

    routeMocks.getTrendingGames.mockResolvedValue({
      games: [null],
      degraded: false,
    });
    const invalid = await requestTrendingGames(config);
    expect(invalid.status).toBe(200);
    expectNoStore(invalid);
    await expect(invalid.json()).resolves.toEqual([]);
  });

  it("keeps base IGDB games no-store when localization lookup fails", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://id.twitch.tv/oauth2/token") {
        return new Response(JSON.stringify({ access_token: "token", expires_in: 7200 }));
      }
      if (url.endsWith("/popularity_primitives")) {
        return new Response(JSON.stringify([{ game_id: 42, popularity_type: 1, value: 100 }]));
      }
      if (url.endsWith("/games")) {
        return new Response(JSON.stringify([{ id: 42, name: "Base Name" }]));
      }
      if (url.endsWith("/game_localizations")) {
        return new Response("localization unavailable", { status: 503 });
      }
      throw new Error(`Unexpected IGDB request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("useRuntimeConfig", () => ({
      igdbClientId: "client",
      igdbClientSecret: "secret",
    }));

    const client = new IgdbClient(new SimpleCache(() => null));
    const response = await requestTrendingGames(
      { igdbClientId: "client", igdbClientSecret: "secret" },
      (limit, language) => client.getTrendingGames(limit, language),
    );

    expect(response.status).toBe(200);
    expectNoStore(response);
    await expect(response.json()).resolves.toEqual([
      { id: 42, name: "Base Name", media_type: "video_game" },
    ]);
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual(
      expect.arrayContaining([
        expect.stringContaining("/popularity_primitives"),
        expect.stringContaining("/games"),
        expect.stringContaining("/game_localizations"),
      ]),
    );
  });
});

describe("public media catalog caching", () => {
  const path = "/api/media-catalog?type=toy&page=1&pageSize=12";

  it("uses the normal cache policy when an item needs fallback metadata", async () => {
    routeMocks.catalogRpc.mockResolvedValueOnce({
      data: [{ content_ids: [42], page: 1, page_size: 12, total_items: 1, total_pages: 1 }],
      error: null,
    });
    routeMocks.getToy.mockResolvedValueOnce(null);

    const response = await request(catalogHandler, path);

    expect(response.status).toBe(200);
    expectDiscoveryCache(response);
    await expect(response.json()).resolves.toEqual({
      data: [{ id: 42, title: "Toy #42", coverUrl: null, href: "/toy/42" }],
      pagination: { page: 1, pageSize: 12, totalItems: 1, totalPages: 1 },
    });
  });

  it("keeps a failed catalog database read out of cache", async () => {
    routeMocks.catalogRpc.mockResolvedValueOnce({ data: null, error: { message: "Unavailable" } });

    const response = await request(catalogHandler, path);

    expect(response.status).toBe(500);
    expectNoStore(response);
  });
});
