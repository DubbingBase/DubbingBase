import { createApp, createError, defineEventHandler, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  useSupabaseAdmin: vi.fn(),
  getCharacterById: vi.fn(),
  getMediaWithVoiceActors: vi.fn(),
  getCharacterProfilePictures: vi.fn(),
  getDubbingProjects: vi.fn(),
  fetchMediaSummary: vi.fn(),
  fetchMediaCredits: vi.fn(),
  getGamePageDubbingProjects: vi.fn(),
  loadGameCharacterCatalog: vi.fn(),
  source: String("tvdb"),
  id: String("77"),
  query: { mediaType: "movie", mediaId: "456" },
}));

vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));
vi.mock("../index", () => ({
  useTmdbClient: () => ({
    fetchMediaSummary: routeMocks.fetchMediaSummary,
    fetchMediaCredits: routeMocks.fetchMediaCredits,
  }),
  useTvdbClient: () => ({ getCharacterById: routeMocks.getCharacterById }),
  useIgdbClient: () => ({ getGameCharacters: vi.fn() }),
}));
vi.mock("../services/media", () => ({
  MediaService: class {
    getMediaWithVoiceActors(...args: unknown[]) {
      return routeMocks.getMediaWithVoiceActors(...args);
    }
    getCharacterProfilePictures(...args: unknown[]) {
      return routeMocks.getCharacterProfilePictures(...args);
    }
  },
}));
vi.mock("../db/queries", () => ({
  getDubbingProjects: routeMocks.getDubbingProjects,
  getGamePageDubbingProjects: routeMocks.getGamePageDubbingProjects,
}));
vi.mock("../game-characters", () => ({
  loadGameCharacterCatalog: routeMocks.loadGameCharacterCatalog,
}));

let handler: typeof import("../../api/character/[source]/[id].get").default;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("getHeader", () => undefined);
  vi.stubGlobal("getQuery", () => routeMocks.query);
  vi.stubGlobal("getRouterParam", (_event: unknown, key: string) =>
    key === "source" ? routeMocks.source : routeMocks.id,
  );
  handler = (await import("../../api/character/[source]/[id].get")).default;
});

/** A Supabase stub whose every query ends with the given role row (or none): the TVDB view looks one up. */
function supabaseWithRole(role: unknown) {
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order", "limit"]) query[method] = () => query;
  query.maybeSingle = async () => ({ data: role, error: null });
  return { from: () => query };
}

beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.source = "tvdb";
  routeMocks.id = "77";
  routeMocks.query = { mediaType: "movie", mediaId: "456" };
  routeMocks.useSupabaseAdmin.mockReturnValue(supabaseWithRole(null));
  routeMocks.getMediaWithVoiceActors.mockResolvedValue({
    media: {
      title: "Batman",
      credits: { cast: [{ id: 123, name: "Original performer", character: "Joker" }] },
    },
  });
  routeMocks.getCharacterProfilePictures.mockResolvedValue({
    characters: [{ id: 77, name: "Joker", image: "https://example.com/joker.jpg" }],
  });
  routeMocks.getCharacterById.mockResolvedValue({
    data: { name: "Joker", image: "https://example.com/joker.jpg", overview: "Role description" },
  });
  routeMocks.getDubbingProjects.mockResolvedValue([
    {
      id: 9,
      language: "fr-FR",
      studio_data: { name: "Studio" },
      works: [
        {
          id: 20,
          character_name: "Joker",
          actor_id: 123,
          performance: "Laughs",
          note: "Film scope",
          voice_actor: { id: 10, firstname: "Jean", lastname: "Test", profile_picture: null },
        },
        { id: 21, character_name: "Robin", actor_id: 124, voice_actor: null },
      ],
    },
  ]);
});

afterAll(() => vi.unstubAllGlobals());

describe("GET /api/character/:source/:id", () => {
  it("uses the show's cast to separate dubbing credits for same-name TVDB roles", async () => {
    routeMocks.query = { mediaType: "tv", mediaId: "60625" };
    routeMocks.getCharacterProfilePictures.mockResolvedValue({
      characters: [
        { id: 77, name: "Rick Sanchez", performer: "Ian Cardoni", image: null },
        { id: 88, name: "Rick Sanchez", performer: "Justin Roiland", image: null },
      ],
    });
    routeMocks.fetchMediaCredits.mockResolvedValue({
      cast: [
        { id: 123, name: "Ian Cardoni", roles: [{ character: "Rick Sanchez (voice)" }] },
        { id: 124, name: "Justin Roiland", roles: [{ character: "Rick Sanchez / Morty Smith" }] },
      ],
    });
    routeMocks.getDubbingProjects.mockResolvedValue([
      {
        id: 9,
        works: [
          { id: 20, actor_id: 123, character_name: "Rick Sanchez" },
          { id: 21, actor_id: 124, character_name: "Rick Sanchez" },
        ],
      },
    ]);

    const app = createApp();
    app.use("/tvdb/77", handler);
    const response = await toWebHandler(app)(new Request("http://localhost/tvdb/77"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      appearances: [{ originalPerformers: [{ id: 123 }], credits: [{ id: 20 }] }],
    });
  });

  it("reports no registered role for a TVDB character DubbingBase does not know yet", async () => {
    const app = createApp();
    app.use("/tvdb/77", handler);
    const response = await toWebHandler(app)(new Request("http://localhost/tvdb/77"));

    expect(await response.json()).toMatchObject({ source: "tvdb", role: null });
  });

  it("returns the registered role and its global character so an admin can manage the link", async () => {
    routeMocks.useSupabaseAdmin.mockReturnValue(
      supabaseWithRole({
        id: "role-1",
        updated_at: "2026-12-01T10:00:00Z",
        global: { id: "char-1", name: "Joker", localized_names: {} },
      }),
    );

    const app = createApp();
    app.use("/tvdb/77", handler);
    const response = await toWebHandler(app)(new Request("http://localhost/tvdb/77"));

    expect(await response.json()).toMatchObject({
      role: {
        kind: "movie",
        id: "role-1",
        updatedAt: "2026-12-01T10:00:00Z",
        globalCharacter: { id: "char-1", name: "Joker" },
      },
    });
  });

  it("verifies the TVDB role in its production and returns only that role's credits", async () => {
    const app = createApp();
    app.use("/tvdb/77", handler);
    const response = await toWebHandler(app)(new Request("http://localhost/tvdb/77"));
    const body: unknown = await response.json();

    expect(response.status).toBe(200);
    expect(routeMocks.getCharacterProfilePictures).toHaveBeenCalledWith(
      "movie",
      456,
      expect.any(Function),
    );
    expect(routeMocks.getDubbingProjects).toHaveBeenCalledWith(456, "movie");
    expect(body).toMatchObject({
      source: "tvdb",
      id: 77,
      name: "Joker",
      appearances: [
        {
          project: { id: 456, content_id: 456, content_type: "movie", title: "Batman" },
          originalPerformers: [{ id: 123, name: "Original performer" }],
          credits: [
            {
              id: 20,
              language: "fr-FR",
              studio: "Studio",
              performance: "Laughs",
              note: "Film scope",
            },
          ],
        },
      ],
    });
  });

  it("does not attach ambiguous same-name roles' credits to one TVDB identity", async () => {
    routeMocks.getCharacterProfilePictures.mockResolvedValue({
      characters: [
        { id: 77, name: "Joker", image: null },
        { id: 88, name: "Joker", image: null },
      ],
    });

    const app = createApp();
    app.use("/tvdb/77", handler);
    const response = await toWebHandler(app)(new Request("http://localhost/tvdb/77"));
    const body: unknown = await response.json();

    expect(response.status).toBe(200);
    expect(routeMocks.getDubbingProjects).not.toHaveBeenCalled();
    expect(body).toMatchObject({ appearances: [{ credits: [] }] });
  });

  it("uses explicit TVDB aliases to identify original performers and dubbed credits", async () => {
    routeMocks.getCharacterProfilePictures.mockResolvedValue({
      characters: [{ id: 77, name: 'Richard "Rick" O\'Connell', image: null }],
    });
    routeMocks.getMediaWithVoiceActors.mockResolvedValue({
      media: { credits: { cast: [{ id: 123, character: "Rick O'Connell" }] } },
    });
    routeMocks.getDubbingProjects.mockResolvedValue([
      { id: 9, language: "fr-FR", works: [{ id: 20, character_name: "Rick O'Connell" }] },
    ]);
    const app = createApp();
    app.use("/tvdb/77", handler);
    const response = await toWebHandler(app)(new Request("http://localhost/tvdb/77"));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      appearances: [{ originalPerformers: [{ id: 123 }], credits: [{ id: 20 }] }],
    });
  });

  it.each([undefined, "mug77"])(
    "preserves game credits and passes through image ID %s",
    async (imageId) => {
      const gameCharacterId = "11111111-1111-4111-8111-111111111111";
      routeMocks.source = "game";
      routeMocks.id = gameCharacterId;
      routeMocks.useSupabaseAdmin.mockReturnValue({
        from: vi.fn(() => ({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: gameCharacterId,
              media: {
                id: 456,
                kind: "video_game",
                content_id: 456,
              },
              name: "Custom hero",
              igdb_character_id: 77,
            },
            error: null,
          }),
        })),
      });
      routeMocks.loadGameCharacterCatalog.mockResolvedValue({
        characters: [
          {
            id: 77,
            name: "IGDB hero",
            games: [456],
            mug_shot: imageId ? { image_id: imageId } : undefined,
            stable_id: `game_character:${gameCharacterId}`,
            game_character_id: gameCharacterId,
            igdb_character_id: 77,
            wikidata_qid: null,
            identity_source: "local",
            local_name: "Custom hero",
            local_updated_at: null,
            igdb_candidate_ids: [],
          },
        ],
        providerStatus: "available",
        localStatus: "available",
      });
      routeMocks.getGamePageDubbingProjects.mockResolvedValue([
        {
          id: 9,
          language: "fr-FR",
          studio_data: { id: 3, name: "Studio" },
          works: [
            {
              id: 20,
              game_character_id: gameCharacterId,
              actor_id: null,
              character_name: "Custom hero",
              performance: "Line",
              note: "Local UUID",
              voice_actor: { id: 10, firstname: "Jean", lastname: "Test", profile_picture: null },
            },
            {
              id: 21,
              game_character_id: null,
              actor_id: 77,
              character_name: "IGDB link",
              performance: "Linked",
              note: null,
              voice_actor: { id: 11, firstname: "A", lastname: "B", profile_picture: null },
            },
            {
              id: 22,
              game_character_id: null,
              actor_id: 9000000077,
              character_name: "Legacy ID",
              performance: null,
              note: "Legacy",
              voice_actor: { id: 12, firstname: "C", lastname: "D", profile_picture: null },
            },
            {
              id: 23,
              game_character_id: null,
              actor_id: 5,
              character_name: "Unrelated",
              performance: null,
              note: null,
              voice_actor: { id: 13, firstname: "E", lastname: "F", profile_picture: null },
            },
          ],
        },
      ]);

      const app = createApp();
      app.use("/game/local", handler);
      const response = await toWebHandler(app)(new Request("http://localhost/game/local"));
      const body: unknown = await response.json();

      expect(response.status).toBe(200);
      expect(body).toMatchObject({
        source: "game",
        id: gameCharacterId,
        name: "Custom hero",
        igdbCharacterId: 77,
        appearances: [
          { credits: [{ id: 20, performance: "Line", note: "Local UUID" }] },
          { credits: [{ id: 21, performance: "Linked" }] },
          { credits: [{ id: 22, note: "Legacy" }] },
        ],
      });
      if (imageId) {
        expect(body).toHaveProperty("image", imageId);
      } else {
        expect(body).not.toHaveProperty("image");
      }
      expect(JSON.stringify(body)).not.toContain('"id":23');
    },
  );

  describe("a movie role", () => {
    const roleId = "11111111-1111-4111-8111-111111111111";
    const globalId = "22222222-2222-4222-8222-222222222222";
    const role = {
      id: roleId,
      name: "Ratchet",
      tmdb_cast_id: 40,
      tvdb_character_id: 7777,
      updated_at: "2026-11-30T10:00:00+00:00",
      media: { id: 7, kind: "movie", content_id: 234004 },
      global: { id: globalId, name: "Ratchet", localized_names: {} },
    };

    function stubRole(data: unknown) {
      routeMocks.source = "movie";
      routeMocks.id = roleId;
      routeMocks.query = { locale: "fr" };
      routeMocks.useSupabaseAdmin.mockReturnValue({
        from: vi.fn(() => ({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
        })),
      });
      routeMocks.fetchMediaSummary.mockResolvedValue({ title: "Ratchet et Clank" });
      routeMocks.fetchMediaCredits.mockResolvedValue({
        cast: [
          { id: 19506, cast_id: 40, name: "James Arnold Taylor", character: "Ratchet (voice)" },
        ],
      });
      routeMocks.getDubbingProjects.mockResolvedValue([
        {
          id: 9,
          language: "fr-FR",
          studio_data: { name: "Studio" },
          works: [
            {
              id: 20,
              movie_character_id: roleId,
              character_name: "Ratchet",
              performance: "Dialogues",
              note: null,
              voice_actor: { id: 10, firstname: "Lucas", lastname: "Hauchard" },
            },
            { id: 21, movie_character_id: null, character_name: "Clank", voice_actor: null },
          ],
        },
        { id: 10, language: "en-US", studio_data: null, works: [] },
      ]);
    }

    async function get() {
      const app = createApp();
      app.use("/movie/role", handler);
      const response = await toWebHandler(app)(new Request("http://localhost/movie/role"));
      return { response, body: await response.json() };
    }

    it("returns the role, its link, and only the credits linked to it, with the original performer", async () => {
      stubRole(role);

      const { response, body } = await get();

      expect(response.status).toBe(200);
      expect(routeMocks.getDubbingProjects).toHaveBeenCalledWith(234004, "movie");
      expect(routeMocks.fetchMediaSummary).toHaveBeenCalledWith(234004, "movie", "fr-FR");
      expect(body).toMatchObject({
        source: "movie",
        tvdbCharacterId: 7777,
        id: roleId,
        name: "Ratchet",
        movieId: 234004,
        updatedAt: role.updated_at,
        globalCharacter: { id: globalId, name: "Ratchet" },
        appearances: [
          {
            project: {
              id: 9,
              content_id: 234004,
              content_type: "movie",
              title: "Ratchet et Clank",
            },
            originalPerformers: [{ id: 19506, name: "James Arnold Taylor" }],
            credits: [{ id: 20, language: "fr-FR", studio: "Studio", performance: "Dialogues" }],
          },
        ],
      });
      expect(body.appearances).toHaveLength(1);
      expect(JSON.stringify(body)).not.toContain('"id":21');
    });

    it("keeps the credits when TMDB is unavailable", async () => {
      stubRole({ ...role, global: null });
      routeMocks.fetchMediaSummary.mockRejectedValue(new Error("TMDB down"));
      routeMocks.fetchMediaCredits.mockRejectedValue(new Error("TMDB down"));

      const { response, body } = await get();

      expect(response.status).toBe(200);
      expect(body.globalCharacter).toBeNull();
      expect(body.appearances).toMatchObject([
        { project: { title: null }, originalPerformers: [], credits: [{ id: 20 }] },
      ]);
    });

    it("answers 404 for an unknown role and for an id that is not a UUID", async () => {
      stubRole(null);
      expect((await get()).response.status).toBe(404);

      routeMocks.id = "not-a-uuid";
      expect((await get()).response.status).toBe(404);
    });
  });

  describe("a show role", () => {
    const roleId = "11111111-1111-4111-8111-111111111111";
    const globalId = "22222222-2222-4222-8222-222222222222";
    const role = {
      id: roleId,
      name: "Philip J. Fry",
      tmdb_credit_id: "5256c8c219c2956ff604858a",
      tvdb_character_id: 4242,
      updated_at: "2026-11-30T10:00:00+00:00",
      media: { id: 7, kind: "tv", content_id: 615 },
      global: { id: globalId, name: "Philip J. Fry", localized_names: {} },
    };

    function stubRole(data: unknown) {
      routeMocks.source = "show";
      routeMocks.id = roleId;
      routeMocks.query = { locale: "fr" };
      routeMocks.useSupabaseAdmin.mockReturnValue({
        from: vi.fn(() => ({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
        })),
      });
      routeMocks.fetchMediaSummary.mockResolvedValue({ name: "Futurama" });
      routeMocks.fetchMediaCredits.mockResolvedValue({
        cast: [
          {
            id: 15831,
            name: "Billy West",
            roles: [{ credit_id: "5256c8c219c2956ff604858a", character: "Philip J. Fry (voice)" }],
          },
        ],
      });
      routeMocks.getDubbingProjects.mockResolvedValue([
        {
          id: 9,
          language: "fr-FR",
          studio_data: { name: "Studio" },
          works: [
            {
              id: 20,
              show_character_id: roleId,
              character_name: "Philip J. Fry",
              performance: "Dialogues",
              note: null,
              voice_actor: { id: 10, firstname: "Lucas", lastname: "Hauchard" },
            },
            { id: 21, show_character_id: null, character_name: "Clank", voice_actor: null },
          ],
        },
        { id: 10, language: "en-US", studio_data: null, works: [] },
      ]);
    }

    async function get() {
      const app = createApp();
      app.use("/show/role", handler);
      const response = await toWebHandler(app)(new Request("http://localhost/show/role"));
      return { response, body: await response.json() };
    }

    it("returns the role, its link, and only the credits linked to it, with the original performer", async () => {
      stubRole(role);

      const { response, body } = await get();

      expect(response.status).toBe(200);
      expect(routeMocks.getDubbingProjects).toHaveBeenCalledWith(615, "tv");
      expect(routeMocks.fetchMediaSummary).toHaveBeenCalledWith(615, "tv", "fr-FR");
      expect(body).toMatchObject({
        source: "show",
        tvdbCharacterId: 4242,
        id: roleId,
        name: "Philip J. Fry",
        showId: 615,
        updatedAt: role.updated_at,
        globalCharacter: { id: globalId, name: "Philip J. Fry" },
        appearances: [
          {
            project: {
              id: 9,
              content_id: 615,
              content_type: "tv",
              title: "Futurama",
            },
            originalPerformers: [{ id: 15831, name: "Billy West" }],
            credits: [{ id: 20, language: "fr-FR", studio: "Studio", performance: "Dialogues" }],
          },
        ],
      });
      expect(body.appearances).toHaveLength(1);
      expect(JSON.stringify(body)).not.toContain('"id":21');
    });

    it("keeps the credits when TMDB is unavailable", async () => {
      stubRole({ ...role, global: null });
      routeMocks.fetchMediaSummary.mockRejectedValue(new Error("TMDB down"));
      routeMocks.fetchMediaCredits.mockRejectedValue(new Error("TMDB down"));

      const { response, body } = await get();

      expect(response.status).toBe(200);
      expect(body.globalCharacter).toBeNull();
      expect(body.appearances).toMatchObject([
        { project: { title: null }, originalPerformers: [], credits: [{ id: 20 }] },
      ]);
    });

    it("answers 404 for an unknown role and for an id that is not a UUID", async () => {
      stubRole(null);
      expect((await get()).response.status).toBe(404);

      routeMocks.id = "not-a-uuid";
      expect((await get()).response.status).toBe(404);
    });
  });
});
