import {
  createApp,
  createError,
  defineEventHandler,
  getQuery,
  toWebHandler,
  type EventHandler,
} from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { getSqliteCache, SqliteCache } from "../../utils/cache/sqlite-store";

const mocks = vi.hoisted(() => ({
  tmdbSearch: vi.fn(async (): Promise<{ results: Array<Record<string, unknown>> }> => ({
    results: [],
  })),
  tmdbSearchByType: vi.fn(async (): Promise<{ results: Array<Record<string, unknown>> }> => ({
    results: [],
  })),
  igdbSearch: vi.fn(async (): Promise<Array<Record<string, unknown>>> => []),
  openLibrarySearch: vi.fn(async (): Promise<Array<Record<string, unknown>>> => []),
  podcastSearch: vi.fn(async (): Promise<Array<Record<string, unknown>>> => []),
  advertisementSearch: vi.fn(async (): Promise<Array<Record<string, unknown>>> => []),
  toySearch: vi.fn(async (): Promise<Array<Record<string, unknown>>> => []),
  voiceActorSearchFails: false,
  voiceActors: new Array<Record<string, unknown>>(),
  useSupabaseAdmin: vi.fn(),
}));

vi.mock("../../utils", () => ({
  useTmdbClient: () => ({
    searchMulti: mocks.tmdbSearch,
    searchByType: mocks.tmdbSearchByType,
  }),
  useIgdbClient: () => ({ searchGames: mocks.igdbSearch }),
  useOpenLibraryClient: () => ({ searchBooks: mocks.openLibrarySearch }),
  usePodcastClient: () => ({ searchPodcasts: mocks.podcastSearch }),
  useAdvertisementClient: () => ({ searchAdvertisements: mocks.advertisementSearch }),
  useToyClient: () => ({ searchToys: mocks.toySearch }),
}));

vi.mock("../../utils/db/client", () => ({ useSupabaseAdmin: mocks.useSupabaseAdmin }));
vi.mock("../../utils/urls/tmdb", () => ({ processMedia: (item: unknown) => item }));
vi.mock("../../utils/cache/sqlite-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../utils/cache/sqlite-store")>()),
  getSqliteCache: vi.fn(() => null),
}));

let handler: EventHandler;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("getQuery", getQuery);
  handler = (await import("../../api/search/index.get")).default;
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSqliteCache).mockReturnValue(null);
  mocks.tmdbSearch.mockResolvedValue({ results: [] });
  mocks.tmdbSearchByType.mockResolvedValue({ results: [] });
  mocks.igdbSearch.mockResolvedValue([]);
  mocks.openLibrarySearch.mockResolvedValue([]);
  mocks.podcastSearch.mockResolvedValue([]);
  mocks.advertisementSearch.mockResolvedValue([]);
  mocks.toySearch.mockResolvedValue([]);
  mocks.voiceActorSearchFails = false;
  mocks.voiceActors = [];

  const voiceActorQuery = {
    select: vi.fn(),
    textSearch: vi.fn(),
    or: vi.fn(),
    limit: vi.fn(() =>
      Object.assign(
        Promise.resolve({
          data: mocks.voiceActors,
          error: mocks.voiceActorSearchFails ? { message: "database unavailable" } : null,
        }),
        { abortSignal: vi.fn() },
      ),
    ),
  };
  voiceActorQuery.select.mockReturnValue(voiceActorQuery);
  voiceActorQuery.textSearch.mockReturnValue(voiceActorQuery);
  voiceActorQuery.or.mockReturnValue(voiceActorQuery);
  mocks.useSupabaseAdmin.mockReturnValue({ from: vi.fn(() => voiceActorQuery) });
});

afterAll(() => vi.unstubAllGlobals());

async function request(path: string): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => handler(event)),
  );
  return toWebHandler(app)(new Request(`http://localhost${path}`));
}

describe("global search response", () => {
  it("reuses SQLite provider results and preloads only existing matches in the same locale", async () => {
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const database = new DatabaseSync(":memory:");
    try {
      vi.mocked(getSqliteCache).mockReturnValue(new SqliteCache(database));
      mocks.igdbSearch.mockResolvedValue([{ id: 21, name: "The Witcher" }]);
      const path = "/?query=The%20Witcher&projection=search-page-with-cached";

      const firstShowSearch = await request(`${path}&type=tv&locale=fr`);
      expect(await firstShowSearch.json()).toEqual({ results: [], cached: [] });
      expect(mocks.igdbSearch).not.toHaveBeenCalled();

      await request(`${path}&type=video_game&locale=fr`);
      const response = await request(`${path}&type=tv&locale=fr`);
      const games = [expect.objectContaining({ id: 21, media_type: "video_game" })];
      expect(await response.json()).toEqual({
        results: [],
        cached: [{ type: "video_game", maxAgeMs: expect.any(Number), results: games }],
      });

      const gameSearch = await request(`${path}&type=video_game&locale=fr`);
      expect(await gameSearch.json()).toMatchObject({ results: games });
      expect(mocks.igdbSearch).toHaveBeenCalledTimes(1);

      const otherLocale = await request(`${path}&type=tv&locale=en`);
      expect(await otherLocale.json()).toEqual({ results: [], cached: [] });
    } finally {
      database.close();
    }
  });

  it("only calls IGDB for a video game search", async () => {
    mocks.igdbSearch.mockResolvedValue([{ id: 21, name: "The Witcher" }]);

    const response = await request("/?query=The%20Witcher&type=video_game");

    expect(await response.json()).toEqual([
      expect.objectContaining({ id: 21, media_type: "video_game" }),
    ]);
    expect(mocks.igdbSearch).toHaveBeenCalledExactlyOnceWith("The Witcher", undefined);
    expect(mocks.tmdbSearch).not.toHaveBeenCalled();
    expect(mocks.tmdbSearchByType).not.toHaveBeenCalled();
    expect(mocks.openLibrarySearch).not.toHaveBeenCalled();
    expect(mocks.podcastSearch).not.toHaveBeenCalled();
    expect(mocks.advertisementSearch).not.toHaveBeenCalled();
    expect(mocks.toySearch).not.toHaveBeenCalled();
    expect(mocks.useSupabaseAdmin).not.toHaveBeenCalled();
    expect(response.headers.has("server-timing")).toBe(false);
  });

  it.each(["movie", "tv"])(
    "preloads %s matches and serves cache hits without a database lookup",
    async (type) => {
      const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
      const database = new DatabaseSync(":memory:");
      onTestFinished(() => database.close());
      vi.mocked(getSqliteCache).mockReturnValue(new SqliteCache(database));
      mocks.tmdbSearchByType.mockResolvedValue({ results: [{ id: 42, name: "The Witcher" }] });

      const path = "/?query=The%20Witcher&locale=fr";
      const response = await request(`${path}&type=${type}`);

      expect(await response.json()).toEqual([
        expect.objectContaining({ id: 42, media_type: type }),
      ]);
      const gameSearch = await request(
        `${path}&type=video_game&projection=search-page-with-cached`,
      );
      const preloaded = [expect.objectContaining({ id: 42, media_type: type })];
      expect(await gameSearch.json()).toEqual({
        results: [],
        cached: [{ type, maxAgeMs: expect.any(Number), results: preloaded }],
      });
      const cachedSearch = await request(`${path}&type=${type}`);
      expect(await cachedSearch.json()).toEqual(preloaded);
      expect(mocks.tmdbSearchByType.mock.calls).toEqual([
        [type, "The Witcher", 1, "fr-FR"],
        [type, "The Witcher", 2, "fr-FR"],
      ]);
      expect(mocks.tmdbSearch).not.toHaveBeenCalled();
      expect(mocks.igdbSearch).toHaveBeenCalledExactlyOnceWith("The Witcher", undefined);
      expect(mocks.useSupabaseAdmin).not.toHaveBeenCalled();
    },
  );

  it("keeps matched portraits and excludes unrelated people from a voice actor search", async () => {
    mocks.voiceActors = [{ id: 12, tmdb_id: 24, firstname: "Alex" }];
    mocks.tmdbSearchByType.mockResolvedValue({
      results: [
        { id: 24, name: "Alex", profile_path: "/alex.jpg" },
        { id: 25, name: "Unrelated Alex" },
      ],
    });

    const response = await request("/?query=Alex&type=voice_actor&projection=search-page");

    expect(await response.json()).toEqual([
      expect.objectContaining({ id: 12, media_type: "voice_actor", profile_path: "/alex.jpg" }),
    ]);
    expect(mocks.tmdbSearchByType).toHaveBeenCalledWith("person", "Alex", 1, "en-US");
    expect(mocks.igdbSearch).not.toHaveBeenCalled();
    expect(mocks.tmdbSearch).not.toHaveBeenCalled();
  });

  it("forwards the trimmed query and locale, then keeps TMDB's own order", async () => {
    mocks.tmdbSearch.mockImplementation(async (_q: string, page: number) =>
      page === 1
        ? {
            results: [
              { id: 30, media_type: "person", name: "C#", popularity: 100_000 },
              { id: 12, media_type: "person", name: "C++", popularity: 1 },
              { id: 11, media_type: "person", name: "C++", popularity: 0 },
            ],
          }
        : { results: [] },
    );

    const response = await request("/?query=%20C%2B%2B%20&locale=fr");
    const results: unknown = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.tmdbSearch).toHaveBeenCalledWith("C++", 1, "fr-FR", expect.any(AbortSignal));
    expect(mocks.tmdbSearch).toHaveBeenCalledWith("C++", 2, "fr-FR", expect.any(AbortSignal));
    expect(results).toEqual([
      expect.objectContaining({ id: 30 }),
      expect.objectContaining({ id: 12 }),
      expect.objectContaining({ id: 11 }),
    ]);
  });

  it("preserves the full default shape and the search-page projection", async () => {
    mocks.tmdbSearch.mockResolvedValue({
      results: [
        {
          id: 8,
          media_type: "person",
          name: "Amélie",
          profile_path: "/amelie.jpg",
          provider_private_field: "kept for existing callers",
        },
      ],
    });

    const full = await request("/?query=Amelie");
    const projected = await request("/?query=Amelie&projection=search-page");

    expect(await full.json()).toEqual([
      expect.objectContaining({ provider_private_field: "kept for existing callers" }),
    ]);
    expect(await projected.json()).toEqual([
      expect.objectContaining({
        id: 8,
        media_type: "person",
        name: "Amélie",
        profile_path: "/amelie.jpg",
      }),
    ]);
  });

  it("keeps partial results available and reports total provider failure", async () => {
    mocks.tmdbSearch.mockRejectedValue(new Error("TMDB unavailable"));

    const partial = await request("/?query=Example");

    expect(partial.status).toBe(200);

    mocks.igdbSearch.mockRejectedValue(new Error("IGDB unavailable"));
    mocks.openLibrarySearch.mockRejectedValue(new Error("OpenLibrary unavailable"));
    mocks.podcastSearch.mockRejectedValue(new Error("Podcast provider unavailable"));
    mocks.advertisementSearch.mockRejectedValue(new Error("Advertisement provider unavailable"));
    mocks.toySearch.mockRejectedValue(new Error("Toy provider unavailable"));
    mocks.voiceActorSearchFails = true;

    const totalFailure = await request("/?query=Example");

    expect(totalFailure.status).toBe(503);
  });

  it("keeps provider results when the voice actor database client cannot initialize", async () => {
    mocks.useSupabaseAdmin.mockImplementation(() => {
      throw new Error("Missing database configuration");
    });
    mocks.tmdbSearch.mockResolvedValue({
      results: [{ id: 21, media_type: "movie", title: "Available movie" }],
    });

    const response = await request("/?query=Available&type=all");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([expect.objectContaining({ id: 21 })]);
  });

  it("returns deadline guidance and scoped cached matches when All has no completed source", async () => {
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const database = new DatabaseSync(":memory:");
    onTestFinished(() => database.close());
    vi.mocked(getSqliteCache).mockReturnValue(new SqliteCache(database));
    mocks.tmdbSearchByType.mockResolvedValue({
      results: [{ id: 21, title: "Cached movie" }],
    });
    await request("/?query=Cached&type=movie");

    const pending = new Promise<never>(() => {});
    mocks.tmdbSearch.mockReturnValue(pending);
    mocks.igdbSearch.mockReturnValue(pending);
    mocks.openLibrarySearch.mockReturnValue(pending);
    mocks.podcastSearch.mockReturnValue(pending);
    mocks.advertisementSearch.mockReturnValue(pending);
    mocks.toySearch.mockReturnValue(pending);
    mocks.useSupabaseAdmin.mockImplementation(() => {
      throw new Error("Missing database configuration");
    });

    vi.useFakeTimers();
    try {
      const requestInFlight = request("/?query=Cached&type=all&projection=search-page-with-cached");
      await vi.advanceTimersByTimeAsync(750);
      const response = await requestInFlight;
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        results: [],
        cached: [{ type: "movie", results: [{ id: 21 }] }],
        timedOut: true,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("meets the All deadline with completed matches even if a provider or page ignores cancellation", async () => {
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const database = new DatabaseSync(":memory:");
    onTestFinished(() => database.close());
    vi.mocked(getSqliteCache).mockReturnValue(new SqliteCache(database));
    const lateBooks = Promise.withResolvers<Array<Record<string, unknown>>>();
    const pendingPage = new Promise<never>(() => {});
    const capturedSignals: AbortSignal[] = [];
    mocks.tmdbSearch.mockImplementation(
      async (_query: string, page: number, _locale: string, signal: AbortSignal) => {
        capturedSignals.push(signal);
        return page === 1
          ? { results: [{ id: 21, media_type: "movie", title: "Deadline fixture" }] }
          : pendingPage;
      },
    );
    mocks.openLibrarySearch.mockImplementationOnce(async (_query: string, signal: AbortSignal) => {
      capturedSignals.push(signal);
      return lateBooks.promise;
    });
    mocks.openLibrarySearch.mockResolvedValue([{ id: 22, title: "Direct audiobook" }]);
    mocks.voiceActors = [{ id: 24, firstname: "Deadline", lastname: "Voice actor" }];

    vi.useFakeTimers();
    try {
      const requestInFlight = request(
        "/?query=Deadline&type=all&projection=search-page-with-cached",
      );
      await vi.advanceTimersByTimeAsync(750);
      const response = await requestInFlight;
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        results: [
          { id: 24, media_type: "voice_actor" },
          { id: 21, media_type: "movie" },
        ],
        timedOut: true,
      });
      expect(capturedSignals).toHaveLength(3);
      expect(capturedSignals.every((signal) => signal.aborted)).toBe(true);

      lateBooks.resolve([{ id: 23, title: "Late audiobook" }]);
      const audiobook = await request("/?query=Deadline&type=audiobook");
      expect(await audiobook.json()).toEqual([expect.objectContaining({ id: 22 })]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([1, 2])(
    "keeps the other TMDB page when page %i fails and retries on the next search",
    async (failedPage) => {
      const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
      const database = new DatabaseSync(":memory:");
      onTestFinished(() => database.close());
      vi.mocked(getSqliteCache).mockReturnValue(new SqliteCache(database));
      let recover = false;
      mocks.tmdbSearch.mockImplementation(async (_query: string, page: number) => {
        if (page === failedPage && !recover) throw new Error("Page unavailable");
        return { results: [{ id: page, media_type: "person", name: `Person ${page}` }] };
      });

      const path = "/?query=Example&locale=en&type=all";
      const partial = await request(path);
      expect(partial.status).toBe(200);
      expect(await partial.json()).toEqual([expect.objectContaining({ id: 3 - failedPage })]);
      const timings = partial.headers.get("server-timing");
      for (const source of [
        "tmdb",
        "tmdb-page-1",
        "tmdb-page-2",
        "voice-actors",
        "igdb",
        "open-library",
        "itunes",
        "advertisements",
        "toys",
        "characters",
        "total",
      ]) {
        expect(timings).toMatch(new RegExp(`(?:^|, )${source};dur=\\d+`));
      }
      expect(timings).not.toContain("Example");

      recover = true;
      const complete = await request(path);
      expect(await complete.json()).toEqual([
        expect.objectContaining({ id: 1 }),
        expect.objectContaining({ id: 2 }),
      ]);

      const cached = await request(path);
      expect(await cached.json()).toEqual([
        expect.objectContaining({ id: 1 }),
        expect.objectContaining({ id: 2 }),
      ]);
      expect(cached.headers.get("server-timing")).not.toContain("tmdb-page-");
      expect(mocks.tmdbSearch).toHaveBeenCalledTimes(4);
    },
  );

  // Recorded 2026-11-08: search/multi returns movie 406994 first for "Watch Out".
  const tmdbWatchOut = () => ({
    results: [
      {
        id: 406994,
        media_type: "movie",
        title: "Better Watch Out",
        release_date: "2017-10-06",
        popularity: 3.0034,
        vote_count: 1725,
      },
      {
        id: 109693,
        media_type: "tv",
        name: "Watch Out Boss",
        first_air_date: "2018-01-01",
        popularity: 1.8628,
      },
      {
        id: 322957,
        media_type: "movie",
        title: "Watch Out",
        release_date: "1953-01-01",
        popularity: 0.3954,
      },
    ],
  });
  const book = (id: number, title: string) => ({
    id,
    title,
    name: title,
    release_date: "2024-01-01",
  });

  it("ranks the provider's first hit first even when its title is an alias", async () => {
    mocks.tmdbSearch.mockImplementation(async (_q: string, page: number) =>
      page === 1 ? tmdbWatchOut() : { results: [] },
    );
    mocks.openLibrarySearch.mockResolvedValue([book(1, "Watch Out"), book(2, "Watch Out Again")]);

    const results: Array<Record<string, unknown>> = await (
      await request("/?query=Watch%20Out")
    ).json();

    // Interleaved by position and weight: movie/tv #0-#2 vs books #0-#1 at weight 0.4.
    expect(results.map(({ media_type, id }) => `${media_type}:${id}`)).toEqual([
      "movie:406994",
      "tv:109693",
      "movie:322957",
      "audiobook:1",
      "audiobook:2",
    ]);
  });

  it("makes no extra provider calls and never returns the internal position", async () => {
    mocks.tmdbSearch.mockImplementation(async (_q: string, page: number) =>
      page === 1 ? tmdbWatchOut() : { results: [] },
    );

    for (const path of ["/?query=Watch%20Out", "/?query=Watch%20Out&projection=search-page"]) {
      const results: Array<Record<string, unknown>> = await (await request(path)).json();
      expect(results.every((entry) => !("provider_rank" in entry))).toBe(true);
      expect(results.every((entry) => typeof entry.score === "number")).toBe(true);
    }
    expect(mocks.tmdbSearch).toHaveBeenCalledTimes(4);
  });

  it("weights media types: voice actors, then movies and shows, games, people, books", async () => {
    mocks.tmdbSearch.mockImplementation(async (_q: string, page: number) =>
      page === 1
        ? {
            results: [
              { id: 1, media_type: "movie", title: "Example" },
              { id: 2, media_type: "person", name: "Example" },
            ],
          }
        : { results: [] },
    );
    mocks.igdbSearch.mockResolvedValue([{ id: 5, name: "Example" }]);
    mocks.openLibrarySearch.mockResolvedValue([book(7, "Example")]);
    mocks.voiceActors = [
      { id: 9, firstname: "Example", lastname: "Actor", voice_actor_name: "Example Actor" },
    ];

    const results: Array<Record<string, unknown>> = await (await request("/?query=Example")).json();

    expect(results.map(({ media_type, id }) => `${media_type}:${id}`)).toEqual([
      "voice_actor:9",
      "movie:1",
      "video_game:5",
      "person:2",
      "audiobook:7",
    ]);
  });

  it.each(["", "&projection=search-page"])(
    "returns raw image identifiers %s",
    async (projection) => {
      mocks.tmdbSearch.mockImplementation(async (_query, page) => ({
        results:
          page === 1
            ? [
                { id: 10, media_type: "person", name: "First Actor", profile_path: "/first.jpg" },
                { id: 11, media_type: "person", name: "Second Actor", profile_path: "/second.jpg" },
              ]
            : [],
      }));
      mocks.igdbSearch.mockResolvedValue([
        {
          id: 20,
          name: "Example Game",
          cover: { image_id: "co20", url: "https://example.com/legacy.jpg" },
        },
      ]);
      mocks.voiceActors = [
        {
          id: 30,
          tmdb_id: 10,
          firstname: "First",
          lastname: "Actor",
          profile_picture: "portraits/30.jpg",
        },
        { id: 31, tmdb_id: 11, firstname: "Second", lastname: "Actor" },
      ];

      const body: unknown = await (await request(`/?query=Example${projection}`)).json();
      expect(body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 20, cover: { image_id: "co20" } }),
          expect.objectContaining({ id: 30, profile_picture: "portraits/30.jpg" }),
          expect.objectContaining({ id: 31, profile_path: "/second.jpg" }),
        ]),
      );
    },
  );

  it("keeps the best TMDB position when the same movie is returned on both pages", async () => {
    const hit = { id: 406994, media_type: "movie", title: "Better Watch Out" };
    const other = { id: 2, media_type: "movie", title: "Other" };
    mocks.tmdbSearch.mockImplementation(async (_q: string, page: number) =>
      page === 1 ? { results: [{ ...other }, { ...hit }] } : { results: [{ ...hit }] },
    );

    const results: Array<Record<string, unknown>> = await (
      await request("/?query=Watch%20Out")
    ).json();

    expect(results.map(({ id }) => id)).toEqual([2, 406994]);
    expect(results[1]?.score).toBeCloseTo(1 / 6);
  });

  it("still ranks other providers when TMDB fails", async () => {
    mocks.tmdbSearch.mockRejectedValue(new Error("TMDB unavailable"));
    mocks.openLibrarySearch.mockResolvedValue([book(7, "Better Watch Out"), book(8, "Another")]);

    const response = await request("/?query=Better%20Watch%20Out");
    const results: Array<Record<string, unknown>> = await response.json();

    expect(response.status).toBe(200);
    expect(results.map(({ id }) => id)).toEqual([7, 8]);
  });
});
