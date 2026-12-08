import { createApp, createError, defineEventHandler, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => {
  const query: Record<string, unknown> = {};
  return {
    useSupabaseAdmin: vi.fn(),
    getGame: vi.fn(),
    getGameCharacters: vi.fn(),
    fetchMediaSummary: vi.fn(),
    getMediaSummaryWithCast: vi.fn(),
    getMediaDetails: vi.fn(),
    getCharacterProfilePictures: vi.fn(),
    id: String("22222222-2222-4222-8222-222222222222"),
    query,
  };
});

vi.mock("../services/media", () => ({
  MediaService: class {
    getCharacterProfilePictures = routeMocks.getCharacterProfilePictures;
  },
}));
vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));
vi.mock("../../utils", () => ({
  useIgdbClient: () => ({
    getGame: routeMocks.getGame,
    getGameCharacters: routeMocks.getGameCharacters,
  }),
  useTmdbClient: () => ({
    fetchMediaSummary: routeMocks.fetchMediaSummary,
    getMediaSummaryWithCast: routeMocks.getMediaSummaryWithCast,
    getMediaDetails: routeMocks.getMediaDetails,
  }),
}));

let handler: typeof import("../../api/characters/[id].get").default;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("getRouterParam", () => routeMocks.id);
  vi.stubGlobal("getQuery", () => routeMocks.query);
  handler = (await import("../../api/characters/[id].get")).default;
});

afterAll(() => vi.unstubAllGlobals());

const character = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Bruce Wayne",
  localized_names: { fr: "Bruce Wayne (VF)" },
  updated_at: "2026-11-30T10:00:00Z",
};
const arkham = { id: 1, kind: "video_game", content_id: 1001 };
const knight = { id: 2, kind: "video_game", content_id: 1002 };
const roles = [
  {
    id: "r-young",
    name: "Young Bruce",
    igdb_character_id: 7,
    wikidata_qid: "Q42",
    media: arkham,
  },
  {
    id: "r-bruce",
    name: "Bruce Wayne",
    igdb_character_id: null,
    wikidata_qid: null,
    media: arkham,
  },
  { id: "r-empty", name: "Bruce", igdb_character_id: null, wikidata_qid: null, media: knight },
];
const works = [
  {
    id: 11,
    game_character_id: "r-bruce",
    performance: "dialogues",
    note: null,
    reviewed_status: "accepted",
    voice_actor: { id: 5, firstname: "Voice", lastname: "Actor", profile_picture: "actor.webp" },
    project: { id: 3, language: "fr-FR", studio_data: { id: 9, name: "Studio", logo_url: null } },
  },
];

function mockDatabase(options?: {
  character?: unknown;
  roles?: unknown[];
  movieRoles?: unknown[];
  showRoles?: unknown[];
  works?: unknown[];
}) {
  const results: Record<string, unknown> = {
    characters: options && "character" in options ? options.character : character,
    game_characters: options?.roles ?? roles,
    movie_characters: options?.movieRoles ?? [],
    show_characters: options?.showRoles ?? [],
    work: options?.works ?? works,
  };
  const from = vi.fn((table: string) => {
    let membership: { column: string; values: readonly unknown[] } | null = null;
    const chain = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      in: vi.fn((column: string, values: readonly unknown[]) => {
        membership = { column, values };
        return chain;
      }),
      order: vi.fn(() => chain),
      // Return the requested slice, as a database page would.
      range: vi.fn((from: number, to: number) => {
        const all = results[table];
        const rows =
          membership && Array.isArray(all)
            ? all.filter((row) => membership?.values.includes(row[membership.column]))
            : all;
        const page = Array.isArray(rows) ? rows.slice(from, to + 1) : rows;
        return {
          then: (resolve: (value: { data: unknown; error: null }) => unknown) =>
            resolve({ data: page, error: null }),
        };
      }),
      maybeSingle: vi.fn(async () => ({ data: results[table], error: null })),
      then: (resolve: (value: { data: unknown; error: null }) => unknown) =>
        resolve({ data: results[table], error: null }),
    };
    return chain;
  });
  routeMocks.useSupabaseAdmin.mockReturnValue({ from });
  return from;
}

async function get(): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => handler(event)),
  );
  return toWebHandler(app)(new Request("http://localhost/x"));
}

beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.id = character.id;
  routeMocks.query = {};
  routeMocks.getGame.mockImplementation(async (id: number) => ({
    id,
    name: `Game ${id}`,
    slug: `game-${id}`,
    first_release_date: 1_441_065_600,
    cover: { image_id: `cover-${id}` },
    screenshots: [{ image_id: `shot-${id}` }],
    platforms: [{ id: 1, name: "PC" }],
  }));
  routeMocks.fetchMediaSummary.mockResolvedValue({
    title: "Ratchet & Clank",
    poster_path: "/p.jpg",
    backdrop_path: "/b.jpg",
    release_date: "2016-04-27",
  });
  routeMocks.getGameCharacters.mockResolvedValue([
    {
      id: 7,
      name: "Young Bruce",
      url: "https://www.igdb.com/characters/young-bruce",
      description: "A boy.",
      species: { id: 1, name: "Human" },
      mug_shot: { image_id: "portrait" },
    },
  ]);
});

describe("GET /api/characters/[id]", () => {
  it("groups explicitly linked roles by game, keeping roles with no credits", async () => {
    mockDatabase();

    const page = await (await get()).json();

    expect(page.appearances.map((a: { contentId: number }) => a.contentId)).toEqual([1001, 1002]);
    // Unranked roles of a game are listed by name.
    expect(page.appearances[0].roles.map((r: { id: string }) => r.id)).toEqual([
      "r-bruce",
      "r-young",
    ]);
    expect(page.appearances[1].roles).toEqual([
      expect.objectContaining({ id: "r-empty", credits: [] }),
    ]);
    expect(page.appearances[0].roles[0].credits).toEqual([
      expect.objectContaining({
        id: 11,
        language: "fr-FR",
        studio: { id: 9, name: "Studio", logoUrl: null },
        reviewedStatus: "accepted",
        voiceActor: { id: 5, firstname: "Voice", lastname: "Actor", profilePicture: "actor.webp" },
      }),
    ]);
    expect(page.appearances[0].game).toEqual({
      slug: "game-1001",
      cover: "cover-1001",
      backdrop: "shot-1001",
      releaseYear: 2015,
      releaseDate: "2015-09-01",
      platforms: ["PC"],
    });
    expect(page.appearances[0].roles[1]).toMatchObject({
      wikidataQid: "Q42",
      igdbUrl: "https://www.igdb.com/characters/young-bruce",
      species: "Human",
    });
    expect(page).toMatchObject({ backdrop: "shot-1001", description: "A boy.", species: "Human" });
    expect(page.appearances[0].title).toBe("Game 1001");
    expect(page.image).toBe("portrait");
  });

  it("only links to IGDB's own site", async () => {
    mockDatabase();
    routeMocks.getGameCharacters.mockResolvedValue([
      { id: 7, name: "Young Bruce", url: "https://evil.example/x" },
    ]);

    const page = await (await get()).json();

    expect(page.appearances[0].roles[0].igdbUrl).toBeNull();
  });

  it("resolves the label for the requested locale and keeps the default name", async () => {
    mockDatabase();
    routeMocks.query = { locale: "fr-FR" };

    const page = await (await get()).json();

    expect(page).toMatchObject({ name: "Bruce Wayne (VF)", defaultName: "Bruce Wayne" });
  });

  it("keeps appearances and credits when IGDB is unavailable", async () => {
    mockDatabase();
    routeMocks.getGame.mockRejectedValue(new Error("offline"));
    routeMocks.getGameCharacters.mockRejectedValue(new Error("offline"));

    const response = await get();
    const page = await response.json();

    expect(response.status).toBe(200);
    expect(page.appearances).toHaveLength(2);
    expect(page.appearances[0].title).toBeNull();
    expect(page.appearances[0].roles[0].credits).toHaveLength(1);
    expect(page.image).toBeNull();
  });

  it("does not read credits for a character with no linked roles", async () => {
    const from = mockDatabase({ roles: [] });

    const page = await (await get()).json();

    expect(page.appearances).toEqual([]);
    expect(from).not.toHaveBeenCalledWith("work");
    expect(routeMocks.getGame).not.toHaveBeenCalled();
  });

  it("reads past the 1000-row page limit instead of dropping roles", async () => {
    const manyRoles = Array.from({ length: 1001 }, (_, index) => ({
      id: `role-${String(index).padStart(4, "0")}`,
      name: `Role ${index}`,
      igdb_character_id: null,
      wikidata_qid: null,
      media: arkham,
    }));
    mockDatabase({ roles: manyRoles, works: [] });

    const page = await (await get()).json();

    expect(page.appearances).toHaveLength(1);
    expect(page.appearances[0].roles).toHaveLength(1001);
  });

  it("lists the films a character appears in, with the credits of its movie roles", async () => {
    const ratchetClank = { id: 5680, kind: "movie", content_id: 234004 };
    mockDatabase({
      movieRoles: [
        {
          id: "m-ratchet",
          name: "Ratchet",
          wikidata_qid: null,
          tvdb_character_id: 7777,
          media: ratchetClank,
        },
      ],
      works: [
        ...works,
        {
          id: 21,
          game_character_id: null,
          movie_character_id: "m-ratchet",
          performance: "dialogues",
          note: null,
          reviewed_status: "accepted",
          voice_actor: { id: 8, firstname: "Voice", lastname: "Twin", profile_picture: null },
          project: { id: 4, language: "fr-FR", studio_data: null },
        },
      ],
    });

    const page = await (await get()).json();

    const film = page.appearances.find(
      (appearance: { contentType: string }) => appearance.contentType === "movie",
    );
    expect(film).toMatchObject({
      mediaId: 5680,
      contentId: 234004,
      title: "Ratchet & Clank",
      game: null,
      movie: { poster: "/p.jpg", backdrop: "/b.jpg", releaseYear: 2016, releaseDate: "2016-04-27" },
    });
    expect(film.roles).toEqual([
      expect.objectContaining({
        id: "m-ratchet",
        name: "Ratchet",
        igdbCharacterId: null,
        igdbUrl: null,
        tvdbCharacterId: 7777,
        tvdbUrl: "https://thetvdb.com/characters/7777",
        credits: [expect.objectContaining({ id: 21, language: "fr-FR" })],
      }),
    ]);
    expect(routeMocks.fetchMediaSummary).toHaveBeenCalledWith(234004, "movie", undefined);
    // Game credits stay on their game roles and games stay games.
    const game = page.appearances.find(
      (appearance: { contentId: number }) => appearance.contentId === 1001,
    );
    expect(game.contentType).toBe("video_game");
    expect(game.roles[0].credits).toEqual([expect.objectContaining({ id: 11 })]);
  });

  it("names the original performer each film role dubs, and the role as credited", async () => {
    const noWayHome = { id: 5681, kind: "movie", content_id: 634649 };
    routeMocks.getMediaSummaryWithCast.mockResolvedValue({
      title: "No Way Home",
      credits: {
        cast: [
          { id: 1136406, cast_id: 7, name: "Tom Holland", profile_path: "/tom.jpg" },
          { id: 37625, cast_id: 8, name: "Andrew Garfield", profile_path: null },
        ],
      },
    });
    mockDatabase({
      movieRoles: [
        {
          id: "m-tom",
          name: "Spider-Man",
          wikidata_qid: null,
          tvdb_character_id: null,
          tmdb_cast_id: 7,
          media: noWayHome,
        },
        {
          id: "m-andrew",
          name: "Spider-Man",
          wikidata_qid: null,
          tvdb_character_id: null,
          tmdb_cast_id: 8,
          media: noWayHome,
        },
        {
          id: "m-unlisted",
          name: "Spider-Man",
          wikidata_qid: null,
          tvdb_character_id: null,
          tmdb_cast_id: 99,
          media: noWayHome,
        },
      ],
      works: [
        ...works,
        {
          id: 31,
          game_character_id: null,
          movie_character_id: "m-andrew",
          performance: "dialogues",
          character_name: "Peter Parker (Andrew Garfield)",
          note: null,
          reviewed_status: "accepted",
          voice_actor: { id: 9, firstname: "Donald", lastname: "Reignoux", profile_picture: null },
          project: { id: 5, language: "fr-FR", studio_data: null },
        },
      ],
    });

    const page = await (await get()).json();

    const film = page.appearances.find(
      (appearance: { contentId: number }) => appearance.contentId === 634649,
    );
    expect(routeMocks.getMediaSummaryWithCast).toHaveBeenCalledTimes(1);
    expect(routeMocks.getMediaSummaryWithCast).toHaveBeenCalledWith("movie", 634649, undefined);
    expect(routeMocks.fetchMediaSummary).not.toHaveBeenCalledWith(634649, "movie", undefined);
    expect(
      film.roles.map((role: { id: string; originalPerformer: unknown }) => [
        role.id,
        role.originalPerformer,
      ]),
    ).toEqual([
      ["m-tom", { id: 1136406, name: "Tom Holland", profilePicture: "/tom.jpg" }],
      ["m-andrew", { id: 37625, name: "Andrew Garfield", profilePicture: null }],
      ["m-unlisted", null],
    ]);
    expect(film.roles.find((role: { id: string }) => role.id === "m-andrew").credits).toEqual([
      expect.objectContaining({ characterName: "Peter Parker (Andrew Garfield)" }),
    ]);
  });

  it("ranks the portrait by popularity: TVDB art of a title with more votes beats the game's", async () => {
    const quiet = { id: 7001, kind: "movie", content_id: 111 };
    const popular = { id: 7002, kind: "movie", content_id: 222 };
    routeMocks.fetchMediaSummary.mockImplementation(async (contentId: number) => ({
      title: `Film ${contentId}`,
      vote_count: contentId === 222 ? 900 : 5,
    }));
    routeMocks.getCharacterProfilePictures.mockImplementation(
      async (_kind: string, contentId: number) => ({
        tvdbId: 1,
        characters: [
          {
            id: contentId,
            name: "Hero",
            image: `https://artworks.thetvdb.com/banners/characters/${contentId}.jpg`,
          },
        ],
      }),
    );
    mockDatabase({
      movieRoles: [
        { id: "m-quiet", name: "Hero", wikidata_qid: null, tvdb_character_id: 111, media: quiet },
        {
          id: "m-popular",
          name: "Hero",
          wikidata_qid: null,
          tvdb_character_id: 222,
          media: popular,
        },
      ],
    });

    const page = await (await get()).json();

    expect(page.image).toBe("https://artworks.thetvdb.com/banners/characters/222.jpg");
    expect(routeMocks.getCharacterProfilePictures).toHaveBeenCalledTimes(1);
  });

  it("keeps the game portrait, with no TVDB call, when the game is more widely played", async () => {
    routeMocks.getGame.mockImplementation(async (id: number) => ({
      id,
      name: `Game ${id}`,
      slug: `game-${id}`,
      rating_count: 5000,
      first_release_date: 1_441_065_600,
      cover: { image_id: `cover-${id}` },
      screenshots: [{ image_id: `shot-${id}` }],
      platforms: [{ id: 1, name: "PC" }],
    }));
    routeMocks.fetchMediaSummary.mockResolvedValue({ title: "Film", vote_count: 40 });
    mockDatabase({
      movieRoles: [
        {
          id: "m-1",
          name: "Hero",
          wikidata_qid: null,
          tvdb_character_id: 111,
          media: { id: 7001, kind: "movie", content_id: 111 },
        },
      ],
    });

    const page = await (await get()).json();

    expect(page.image).toBe("portrait");
    expect(routeMocks.getCharacterProfilePictures).not.toHaveBeenCalled();
  });

  it.each([
    ["an untrusted host", "https://evil.example/x.jpg"],
    ["a generic actor photo", "https://artworks.thetvdb.com/banners/v4/actor/5/photo/a.jpg"],
  ])("falls back to the game portrait when TVDB only has %s", async (_label, image) => {
    routeMocks.getCharacterProfilePictures.mockResolvedValue({
      tvdbId: 1,
      characters: [{ id: 111, name: "Hero", image }],
    });
    mockDatabase({
      movieRoles: [
        {
          id: "m-1",
          name: "Hero",
          wikidata_qid: null,
          tvdb_character_id: 111,
          media: { id: 7001, kind: "movie", content_id: 111 },
        },
      ],
    });

    const page = await (await get()).json();

    expect(page.image).toBe("portrait");
  });

  it("asks TMDB in the visitor's language and keeps the film when TMDB is unavailable", async () => {
    mockDatabase({
      movieRoles: [
        {
          id: "m-ratchet",
          name: "Ratchet",
          wikidata_qid: null,
          media: { id: 5680, kind: "movie", content_id: 234004 },
        },
      ],
    });
    routeMocks.query = { locale: "fr" };
    routeMocks.fetchMediaSummary.mockRejectedValue(new Error("offline"));

    const page = await (await get()).json();

    expect(routeMocks.fetchMediaSummary).toHaveBeenCalledWith(234004, "movie", "fr-FR");
    expect(page.appearances).toContainEqual(
      expect.objectContaining({ contentType: "movie", title: null, movie: null }),
    );
  });

  it("lists the shows a character appears in, with the credits of its show roles and the show's TMDB details", async () => {
    routeMocks.fetchMediaSummary.mockImplementation(async (_id: number, kind: string) =>
      kind === "tv"
        ? { name: "Futurama", first_air_date: "1999-03-28", poster_path: "/futurama.jpg" }
        : { title: "Ratchet & Clank", release_date: "2016-04-26", poster_path: "/p.jpg" },
    );
    mockDatabase({
      showRoles: [
        {
          id: "s-fry",
          name: "Philip J. Fry",
          wikidata_qid: null,
          tvdb_character_id: null,
          media: { id: 5681, kind: "tv", content_id: 615 },
        },
      ],
      works: [
        ...works,
        {
          id: 31,
          game_character_id: null,
          movie_character_id: null,
          show_character_id: "s-fry",
          performance: "dialogues",
          note: null,
          reviewed_status: "accepted",
          voice_actor: { id: 9, firstname: "Voice", lastname: "Fry", profile_picture: null },
          project: { id: 6, language: "fr-FR", studio_data: null },
        },
      ],
    });

    const page = await (await get()).json();

    const show = page.appearances.find(
      (appearance: { contentType: string }) => appearance.contentType === "tv",
    );
    expect(show).toMatchObject({
      mediaId: 5681,
      contentId: 615,
      title: "Futurama",
      game: null,
      movie: null,
      show: { poster: "/futurama.jpg", releaseYear: 1999 },
    });
    expect(show.roles).toEqual([
      expect.objectContaining({
        id: "s-fry",
        name: "Philip J. Fry",
        tvdbCharacterId: null,
        tvdbUrl: null,
        credits: [expect.objectContaining({ id: 31, language: "fr-FR" })],
      }),
    ]);
    expect(routeMocks.fetchMediaSummary).toHaveBeenCalledWith(615, "tv", undefined);
  });

  it("lists appearances newest first across media, same date by title, unknown dates last", async () => {
    const film = { id: 5680, kind: "movie", content_id: 234004 };
    const show = { id: 5681, kind: "tv", content_id: 615 };
    const undated = { id: 3, kind: "video_game", content_id: 1003 };
    mockDatabase({
      roles: [
        { id: "g-old", name: "Bruce", igdb_character_id: null, wikidata_qid: null, media: arkham },
        { id: "g-new", name: "Bruce", igdb_character_id: null, wikidata_qid: null, media: knight },
        {
          id: "g-none",
          name: "Bruce",
          igdb_character_id: null,
          wikidata_qid: null,
          media: undated,
        },
      ],
      movieRoles: [
        { id: "m", name: "Bruce", wikidata_qid: null, tvdb_character_id: null, media: film },
      ],
      showRoles: [
        { id: "s", name: "Bruce", wikidata_qid: null, tvdb_character_id: null, media: show },
      ],
      works: [],
    });
    const releases: Record<number, number | undefined> = {
      1001: Date.UTC(2015, 8, 1) / 1000,
      1002: Date.UTC(2023, 9, 20) / 1000,
      1003: undefined,
    };
    routeMocks.getGame.mockImplementation(async (id: number) => ({
      id,
      name: `Game ${id}`,
      ...(releases[id] === undefined ? {} : { first_release_date: releases[id] }),
    }));
    routeMocks.fetchMediaSummary.mockImplementation(async (_id: number, kind: string) =>
      kind === "movie"
        ? { title: "A film", release_date: "2021-12-15" }
        : // Same day as the film: the title decides.
          { name: "A show", first_air_date: "2021-12-15" },
    );

    const page = await (await get()).json();

    expect(page.appearances.map((a: { contentId: number }) => a.contentId)).toEqual([
      1002, 234004, 615, 1001, 1003,
    ]);
  });

  it("orders the roles of a game by its cast order, then by name", async () => {
    mockDatabase({
      roles: [
        {
          id: "r-a",
          name: "Ciri",
          cast_order: { position: 9 },
          igdb_character_id: null,
          wikidata_qid: null,
          media: arkham,
        },
        {
          id: "r-b",
          name: "Ciri (child)",
          cast_order: { position: 2 },
          igdb_character_id: null,
          wikidata_qid: null,
          media: arkham,
        },
        {
          id: "r-c",
          name: "Ashen Ciri",
          cast_order: null,
          igdb_character_id: null,
          wikidata_qid: null,
          media: arkham,
        },
        {
          id: "r-d",
          name: "Ciri (dream)",
          igdb_character_id: null,
          wikidata_qid: null,
          media: arkham,
        },
      ],
      works: [],
    });

    const page = await (await get()).json();

    expect(
      page.appearances[0].roles.map((r: { id: string; castRank: number | null }) => [
        r.id,
        r.castRank,
      ]),
    ).toEqual([
      ["r-b", 2],
      ["r-a", 9],
      ["r-c", null],
      ["r-d", null],
    ]);
  });

  it("returns 404 for an unknown or malformed id", async () => {
    mockDatabase({ character: null });
    expect((await get()).status).toBe(404);

    routeMocks.id = "not-a-uuid";
    expect((await get()).status).toBe(404);
  });
});
