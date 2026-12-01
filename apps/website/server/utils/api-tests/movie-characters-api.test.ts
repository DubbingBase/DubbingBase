import { createApp, createRouter, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiScope } from "../../../shared/api-scopes";

const routeMocks = vi.hoisted(() => ({
  authenticateApiToken: vi.fn(),
  fetchMediaCredits: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  useSupabaseAdmin: vi.fn(),
}));

vi.mock("../api-v1/tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-v1/tokens")>()),
  authenticateApiToken: routeMocks.authenticateApiToken,
}));
vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));
vi.mock("../index", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../index")>()),
  useTmdbClient: () => ({ fetchMediaCredits: routeMocks.fetchMediaCredits }),
}));

type QueryResult = { data: unknown; error: null };

class Query implements PromiseLike<QueryResult> {
  constructor(private readonly value: unknown) {}
  select() {
    return this;
  }
  eq() {
    return this;
  }
  in() {
    return this;
  }
  order() {
    return this;
  }
  range() {
    return this;
  }
  maybeSingle() {
    return Promise.resolve({
      data: Array.isArray(this.value) ? (this.value[0] ?? null) : this.value,
      error: null,
    });
  }
  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve({ data: this.value, error: null }).then(onfulfilled, onrejected);
  }
}

// Ratchet & Clank (2016): TMDB movie 234004; James Arnold Taylor is TMDB person 19506, cast entry 40.
const movie = { id: 5680, kind: "movie", content_id: 234004 };
const castId = 40;
const personId = 19506;
const globalId = "a5c789c6-49ea-4f9a-a6bb-41494826e92a";
const roleId = "11111111-1111-4111-8111-111111111111";
const requestId = "33333333-3333-4333-8333-333333333333";
const roleVersion = "2026-11-30T10:00:00+00:00";
const tables: Record<string, unknown> = {};

const credits = {
  cast: [
    { id: 99, cast_id: 3, name: "Someone Else", character: "Clank" },
    { id: personId, cast_id: castId, name: "James Arnold Taylor", character: "Ratchet (voice)" },
  ],
};
const role = {
  movie_character_id: roleId,
  name: "Ratchet",
  tmdb_cast_id: castId,
  tvdb_character_id: null,
  wikidata_qid: null,
  updated_at: "2026-11-30T10:05:00+00:00",
};
const linkedRole = { ...role, character_id: globalId, created: false };

let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  const [post, patch, put, cast, list] = await Promise.all([
    import("../../api/v1/[type]/[id]/characters.post"),
    import("../../api/v1/[type]/[id]/characters/[characterId].patch"),
    import("../../api/v1/[type]/[id]/characters/[characterId]/character.put"),
    import("../../api/v1/[type]/[id]/cast/[castId]/character.put"),
    import("../../api/v1/[type]/[id]/characters.get"),
  ]);
  const router = createRouter();
  router.post("/:type/:id/characters", post.default);
  router.patch("/:type/:id/characters/:characterId", patch.default);
  router.put("/:type/:id/characters/:characterId/character", put.default);
  router.put("/:type/:id/cast/:castId/character", cast.default);
  router.get("/:type/:id/characters", list.default);
  const app = createApp();
  app.use(router);
  handle = toWebHandler(app);
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(tables)) delete tables[key];
  Object.assign(tables, {
    media: movie,
    movie_characters: { id: roleId, updated_at: roleVersion, tmdb_cast_id: castId, media: movie },
    characters: { id: globalId },
  });
  routeMocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "admin-user",
    scopes: ["characters:read", "characters:create", "characters:update"] satisfies ApiScope[],
  });
  routeMocks.fetchMediaCredits.mockResolvedValue(credits);
  routeMocks.rpc.mockResolvedValue({ data: linkedRole, error: null });
  routeMocks.from.mockImplementation((table: string) => new Query(tables[table] ?? null));
  routeMocks.useSupabaseAdmin.mockImplementation(() => ({
    from: routeMocks.from,
    rpc: routeMocks.rpc,
  }));
});

afterAll(() => vi.unstubAllGlobals());

function call(method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { authorization: "Bearer dbk_live_test" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (method !== "GET") headers["idempotency-key"] = requestId;
  return handle(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

const rolePath = `/movies/234004/characters/${roleId}`;
const castPath = `/movies/234004/cast/${castId}/character`;

describe("POST /movies/{id}/characters", () => {
  it("registers the movie character of a TMDB cast entry", async () => {
    routeMocks.rpc.mockResolvedValue({ data: { ...role, created: true }, error: null });

    const response = await call("POST", "/movies/234004/characters", {
      name: " Ratchet ",
      tmdb_cast_id: castId,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ movie_character_id: roleId, created: true });
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_create_movie_character", {
      p_actor_id: "admin-user",
      p_request_id: requestId,
      p_tmdb_movie_id: 234004,
      p_name: "Ratchet",
      p_tmdb_cast_id: castId,
    });
  });

  it("registers a movie character that has no cast entry without sending one", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: { ...role, tmdb_cast_id: null, created: true },
      error: null,
    });

    const response = await call("POST", "/movies/234004/characters", { name: "Narrator" });

    expect(response.status).toBe(200);
    // The database function defaults the cast entry to null, so a name-only role omits it.
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_create_movie_character", {
      p_actor_id: "admin-user",
      p_request_id: requestId,
      p_tmdb_movie_id: 234004,
      p_name: "Narrator",
    });
  });

  it("registers the movie character with the TVDB character it stands for", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: { ...role, tvdb_character_id: 7777, created: true },
      error: null,
    });

    const response = await call("POST", "/movies/234004/characters", {
      name: "Ratchet",
      tmdb_cast_id: castId,
      tvdb_character_id: 7777,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ tvdb_character_id: 7777 });
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "api_create_movie_character",
      expect.objectContaining({ p_tvdb_character_id: 7777 }),
    );
  });

  it("refuses a TVDB character on a game", async () => {
    const response = await call("POST", "/games/1942/characters", {
      name: "Ratchet",
      tvdb_character_id: 7777,
    });

    expect(response.status).toBe(422);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("refuses an IGDB id on a movie and a TMDB cast entry on a game", async () => {
    const igdbOnMovie = await call("POST", "/movies/234004/characters", {
      name: "Ratchet",
      igdb_character_id: 5,
    });
    const tmdbOnGame = await call("POST", "/games/1942/characters", {
      name: "Ratchet",
      tmdb_cast_id: castId,
    });

    expect(igdbOnMovie.status).toBe(422);
    expect(tmdbOnGame.status).toBe(422);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });
});

describe("PATCH /movies/{id}/characters/{characterId}", () => {
  it("sets the references with the character's current version", async () => {
    routeMocks.rpc.mockResolvedValue({ data: role, error: null });

    const response = await call("PATCH", rolePath, { references: { wikidata_qid: "Q1" } });

    expect(response.status).toBe(200);
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_update_movie_character_references", {
      p_actor_id: "admin-user",
      p_request_id: requestId,
      p_movie_character_id: roleId,
      p_expected_updated_at: roleVersion,
      p_references: { wikidata_qid: "Q1" },
    });
  });

  it("sets and clears the TVDB character, and refuses it on a game", async () => {
    routeMocks.rpc.mockResolvedValue({ data: role, error: null });

    const set = await call("PATCH", rolePath, { references: { tvdb_character_id: 7777 } });
    const clear = await call("PATCH", rolePath, { references: { tvdb_character_id: null } });

    expect([set.status, clear.status]).toEqual([200, 200]);
    expect(routeMocks.rpc).toHaveBeenLastCalledWith(
      "api_update_movie_character_references",
      expect.objectContaining({ p_references: { tvdb_character_id: null } }),
    );
    routeMocks.rpc.mockClear();
    const onGame = await call("PATCH", `/games/1942/characters/${roleId}`, {
      references: { tvdb_character_id: 7777 },
    });
    expect(onGame.status).toBe(422);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("refuses an IGDB reference on a movie and returns 404 for another movie's character", async () => {
    expect((await call("PATCH", rolePath, { references: { igdb_character_id: 5 } })).status).toBe(
      422,
    );

    tables.movie_characters = null;
    expect((await call("PATCH", rolePath, { references: { tmdb_cast_id: castId } })).status).toBe(
      404,
    );
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });
});

describe("PUT /movies/{id}/characters/{characterId}/character", () => {
  const link = (body: unknown) => call("PUT", `${rolePath}/character`, body);

  it("links to an existing DubbingBase character with the role's current version", async () => {
    const response = await link({ character_id: globalId });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ character_id: globalId });
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_set_movie_character_character", {
      p_actor_id: "admin-user",
      p_request_id: requestId,
      p_movie_character_id: roleId,
      p_expected_updated_at: roleVersion,
      p_character_id: globalId,
    });
  });

  it("unlinks with a null character_id without looking a character up", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: { ...linkedRole, character_id: null },
      error: null,
    });

    const response = await link({ character_id: null });

    expect((await response.json()).character_id).toBeNull();
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "api_set_movie_character_character",
      expect.objectContaining({ p_character_id: null }),
    );
    expect(routeMocks.from).not.toHaveBeenCalledWith("characters");
  });

  it("creates a character and links it", async () => {
    routeMocks.rpc.mockResolvedValue({ data: { ...linkedRole, created: true }, error: null });

    const response = await link({ create_character: { name: " Ratchet (VF) " } });

    expect((await response.json()).created).toBe(true);
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_create_character_for_movie_character", {
      p_actor_id: "admin-user",
      p_request_id: requestId,
      p_movie_character_id: roleId,
      p_expected_updated_at: roleVersion,
      p_name: "Ratchet (VF)",
    });
  });

  it.each([
    ["neither field", {}],
    ["both fields", { character_id: globalId, create_character: {} }],
    ["a malformed character id", { character_id: "nope" }],
    ["an unknown field", { character_id: globalId, extra: 1 }],
  ])("rejects %s before any write", async (_label, body) => {
    const response = await link(body);

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("returns 404 for a movie character that is not in this movie", async () => {
    tables.movie_characters = null;

    expect((await link({ character_id: globalId })).status).toBe(404);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("returns 422 for a DubbingBase character that does not exist", async () => {
    tables.characters = null;

    const response = await link({ character_id: globalId });

    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe("invalid_reference");
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["42501", 403],
    ["22023", 422],
    ["P0002", 404],
    ["23503", 404],
    ["55000", 409],
    ["23505", 409],
    ["XX000", 500],
  ])("maps database error %s to HTTP %i", async (code, status) => {
    routeMocks.rpc.mockResolvedValue({ data: null, error: { code } });

    expect((await link({ character_id: globalId })).status).toBe(status);
  });

  it("requires the characters:update scope", async () => {
    routeMocks.authenticateApiToken.mockResolvedValue({
      tokenId: "token",
      userId: "admin-user",
      scopes: ["characters:read"] satisfies ApiScope[],
    });

    expect((await link({ character_id: globalId })).status).toBe(403);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });
});

describe("PUT /movies/{id}/cast/{castId}/character", () => {
  const link = (body: unknown, path = castPath) => call("PUT", path, body);

  it("links an entry that already has a movie character and returns the entry", async () => {
    const response = await link({ character_id: globalId });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      movie_character_id: roleId,
      tmdb_cast_id: castId,
      character_id: globalId,
      tmdb_person_id: personId,
      person_name: "James Arnold Taylor",
      character: "Ratchet",
    });
    expect(routeMocks.fetchMediaCredits).toHaveBeenCalledWith("movie", 234004, "en-US");
    expect(routeMocks.rpc).toHaveBeenCalledTimes(1);
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_set_movie_character_character", {
      p_actor_id: "admin-user",
      p_request_id: requestId,
      p_movie_character_id: roleId,
      p_expected_updated_at: roleVersion,
      p_character_id: globalId,
    });
  });

  it("registers the movie character first, under a request id derived from the key", async () => {
    tables.movie_characters = null;
    routeMocks.rpc.mockImplementation(async (name: string) => ({
      data: name === "api_create_movie_character" ? { ...role, created: true } : linkedRole,
      error: null,
    }));

    const response = await link({ character_id: globalId });
    await link({ character_id: globalId });

    expect(response.status).toBe(200);
    const [created, linked] = routeMocks.rpc.mock.calls;
    expect(created?.[0]).toBe("api_create_movie_character");
    expect(created?.[1]).toMatchObject({
      p_tmdb_movie_id: 234004,
      p_name: "Ratchet",
      p_tmdb_cast_id: castId,
    });
    expect(created?.[1].p_request_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created?.[1].p_request_id).not.toBe(requestId);
    expect(linked?.[0]).toBe("api_set_movie_character_character");
    expect(linked?.[1]).toMatchObject({ p_request_id: requestId, p_movie_character_id: roleId });
    // A retry derives the same request id.
    expect(routeMocks.rpc.mock.calls[2]?.[1].p_request_id).toBe(created?.[1].p_request_id);
  });

  it("creates a character for the entry", async () => {
    routeMocks.rpc.mockResolvedValue({ data: { ...linkedRole, created: true }, error: null });

    const response = await link({ create_character: {} });

    expect((await response.json()).created).toBe(true);
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "api_create_character_for_movie_character",
      expect.objectContaining({ p_movie_character_id: roleId }),
    );
  });

  it("returns 404 when unlinking an entry that has no movie character", async () => {
    tables.movie_characters = null;

    expect((await link({ character_id: null })).status).toBe(404);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("looks the entry up by cast_id, not by the person's id", async () => {
    expect(
      (await link({ character_id: globalId }, `/movies/234004/cast/${personId}/character`)).status,
    ).toBe(404);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("returns 404 for a cast entry that is not in this movie", async () => {
    expect(
      (await link({ character_id: globalId }, "/movies/234004/cast/777/character")).status,
    ).toBe(404);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("returns 404 for a movie that DubbingBase does not have", async () => {
    tables.media = null;

    expect((await link({ character_id: globalId })).status).toBe(404);
    expect(routeMocks.fetchMediaCredits).not.toHaveBeenCalled();
  });

  it("refuses a missing character before registering a movie character", async () => {
    tables.movie_characters = null;
    tables.characters = null;

    const response = await link({ character_id: globalId });

    expect(response.status).toBe(422);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("returns 422 when TMDB names no character and 502 when TMDB cannot be reached", async () => {
    routeMocks.fetchMediaCredits.mockResolvedValueOnce({
      cast: [{ id: personId, cast_id: castId, name: "James Arnold Taylor", character: "" }],
    });
    expect((await link({ character_id: globalId })).status).toBe(422);

    routeMocks.fetchMediaCredits.mockRejectedValueOnce(new Error("TMDB down"));
    expect((await link({ character_id: globalId })).status).toBe(502);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("only exists for movies", async () => {
    expect(
      (await link({ character_id: globalId }, `/games/1942/cast/${castId}/character`)).status,
    ).toBe(400);
  });
});

describe("GET /movies/{id}/characters", () => {
  it("shows the movie characters with their link, on the entry of the credits that voice them", async () => {
    tables.dubbing_projects = [{ id: 71, language: "fr-FR", media: movie }];
    tables.work = [
      {
        dubbing_project_id: 71,
        character_name: "Ratchet",
        game_character_id: null,
        movie_character_id: roleId,
        show_character_id: null,
      },
      {
        dubbing_project_id: 71,
        // Credits of a role are one entry whatever name they were written under.
        character_name: "Ratchet (young)",
        game_character_id: null,
        movie_character_id: roleId,
        show_character_id: null,
      },
      {
        dubbing_project_id: 71,
        character_name: "Clank",
        game_character_id: null,
        movie_character_id: null,
        show_character_id: null,
      },
      // A credit with no role is its own entry, even when a role has the same name.
      {
        dubbing_project_id: 71,
        character_name: "Guard",
        game_character_id: null,
        movie_character_id: null,
        show_character_id: null,
      },
    ];
    tables.movie_characters = [
      {
        id: roleId,
        name: "Ratchet",
        tmdb_cast_id: castId,
        tvdb_character_id: null,
        wikidata_qid: null,
        character_id: globalId,
        media: movie,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Guard",
        tmdb_cast_id: 41,
        tvdb_character_id: null,
        wikidata_qid: null,
        character_id: null,
        media: movie,
      },
    ];

    const response = await call("GET", "/movies/234004/characters");

    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual([
      expect.objectContaining({ name: "Clank", movie_character_id: null, credits: 1 }),
      expect.objectContaining({ name: "Guard", movie_character_id: null, credits: 1 }),
      // A role without credits stands alone.
      expect.objectContaining({
        name: "Guard",
        movie_character_id: "22222222-2222-4222-8222-222222222222",
        character_id: null,
        tmdb_cast_id: 41,
        credits: 0,
      }),
      expect.objectContaining({
        name: "Ratchet",
        game_character_id: null,
        movie_character_id: roleId,
        character_id: globalId,
        tmdb_cast_id: castId,
        credits: 2,
      }),
    ]);
  });
});
