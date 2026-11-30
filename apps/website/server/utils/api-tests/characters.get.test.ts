import { createApp, createError, defineEventHandler, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => {
  const query: Record<string, unknown> = {};
  return {
    useSupabaseAdmin: vi.fn(),
    getGame: vi.fn(),
    getGameCharacters: vi.fn(),
    id: String("22222222-2222-4222-8222-222222222222"),
    query,
  };
});

vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));
vi.mock("../../utils", () => ({
  useIgdbClient: () => ({
    getGame: routeMocks.getGame,
    getGameCharacters: routeMocks.getGameCharacters,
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

function mockDatabase(options?: { character?: unknown; roles?: unknown[]; works?: unknown[] }) {
  const results: Record<string, unknown> = {
    characters: options && "character" in options ? options.character : character,
    game_characters: options?.roles ?? roles,
    work: options?.works ?? works,
  };
  const from = vi.fn((table: string) => {
    const chain = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      in: vi.fn(() => chain),
      order: vi.fn(() => chain),
      // Return the requested slice, as a database page would.
      range: vi.fn((from: number, to: number) => {
        const rows = results[table];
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
    expect(page.appearances[0].roles.map((r: { id: string }) => r.id)).toEqual([
      "r-young",
      "r-bruce",
    ]);
    expect(page.appearances[1].roles).toEqual([
      expect.objectContaining({ id: "r-empty", credits: [] }),
    ]);
    expect(page.appearances[0].roles[1].credits).toEqual([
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
      platforms: ["PC"],
    });
    expect(page.appearances[0].roles[0]).toMatchObject({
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
    expect(page.appearances[0].roles[1].credits).toHaveLength(1);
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

  it("returns 404 for an unknown or malformed id", async () => {
    mockDatabase({ character: null });
    expect((await get()).status).toBe(404);

    routeMocks.id = "not-a-uuid";
    expect((await get()).status).toBe(404);
  });
});
