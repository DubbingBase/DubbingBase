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

// Futurama: TMDB show 615; Billy West is TMDB person 15831 and plays Fry (credit 52fe4...).
const show = { id: 5681, kind: "tv", content_id: 615 };
const creditId = "5256c8c219c2956ff604858a";
const personId = 15831;
const globalId = "a5c789c6-49ea-4f9a-a6bb-41494826e92a";
const roleId = "11111111-1111-4111-8111-111111111111";
const requestId = "33333333-3333-4333-8333-333333333333";
const roleVersion = "2026-11-30T10:00:00+00:00";
const tables: Record<string, unknown> = {};

// A show's cast comes as aggregate credits: one entry per person, one role (credit) per character.
const credits = {
  cast: [
    {
      id: 99,
      name: "Someone Else",
      roles: [{ credit_id: "5256c8c219c2956ff604858b", character: "Leela" }],
    },
    {
      id: personId,
      name: "Billy West",
      roles: [
        { credit_id: creditId, character: "Philip J. Fry (voice)" },
        {
          credit_id: "5256c8c219c2956ff604858c",
          character: "Professor Farnsworth",
          episode_count: 3,
        },
      ],
    },
  ],
};
const role = {
  show_character_id: roleId,
  name: "Philip J. Fry",
  tmdb_credit_id: creditId,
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
    media: show,
    show_characters: { id: roleId, updated_at: roleVersion, tmdb_credit_id: creditId, media: show },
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

describe("POST /shows/{id}/characters", () => {
  it("registers the show character of a TMDB credit", async () => {
    routeMocks.rpc.mockResolvedValue({ data: { ...role, created: true }, error: null });

    const response = await call("POST", "/shows/615/characters", {
      name: " Philip J. Fry ",
      tmdb_credit_id: creditId,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ show_character_id: roleId, created: true });
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_create_show_character", {
      p_actor_id: "admin-user",
      p_request_id: requestId,
      p_tmdb_show_id: 615,
      p_name: "Philip J. Fry",
      p_tmdb_credit_id: creditId,
    });
  });

  it("registers a show character that has no credit without sending one", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: { ...role, tmdb_credit_id: null, created: true },
      error: null,
    });

    const response = await call("POST", "/shows/615/characters", { name: "Narrator" });

    expect(response.status).toBe(200);
    // The database function defaults the credit to null, so a name-only role omits it.
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_create_show_character", {
      p_actor_id: "admin-user",
      p_request_id: requestId,
      p_tmdb_show_id: 615,
      p_name: "Narrator",
    });
  });

  it("registers the show character with the TVDB character it stands for", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: { ...role, tvdb_character_id: 7777, created: true },
      error: null,
    });

    const response = await call("POST", "/shows/615/characters", {
      name: "Philip J. Fry",
      tmdb_credit_id: creditId,
      tvdb_character_id: 7777,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ tvdb_character_id: 7777 });
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "api_create_show_character",
      expect.objectContaining({ p_tvdb_character_id: 7777 }),
    );
  });

  it("refuses the references of another medium", async () => {
    const igdbOnShow = await call("POST", "/shows/615/characters", {
      name: "Fry",
      igdb_character_id: 5,
    });
    const castOnShow = await call("POST", "/shows/615/characters", {
      name: "Fry",
      tmdb_cast_id: 4,
    });
    const creditOnMovie = await call("POST", "/movies/234004/characters", {
      name: "Fry",
      tmdb_credit_id: creditId,
    });
    const creditOnGame = await call("POST", "/games/1942/characters", {
      name: "Fry",
      tmdb_credit_id: creditId,
    });
    const malformed = await call("POST", "/shows/615/characters", {
      name: "Fry",
      tmdb_credit_id: "42",
    });

    expect(
      [igdbOnShow, castOnShow, creditOnMovie, creditOnGame, malformed].map((r) => r.status),
    ).toEqual([422, 422, 422, 422, 400]);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });
});

describe("PATCH /shows/{id}/characters/{characterId}", () => {
  it("sets the references with the character's current version", async () => {
    routeMocks.rpc.mockResolvedValue({ data: role, error: null });

    const response = await call("PATCH", `/shows/615/characters/${roleId}`, {
      references: { tmdb_credit_id: creditId, wikidata_qid: "Q1234" },
    });

    expect(response.status).toBe(200);
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_update_show_character_references", {
      p_actor_id: "admin-user",
      p_request_id: requestId,
      p_show_character_id: roleId,
      p_expected_updated_at: roleVersion,
      p_references: { tmdb_credit_id: creditId, wikidata_qid: "Q1234" },
    });
  });

  it.each([7777, null])("updates the TVDB character to %s", async (tvdbCharacterId) => {
    routeMocks.rpc.mockResolvedValue({
      data: { ...role, tvdb_character_id: tvdbCharacterId },
      error: null,
    });

    const response = await call("PATCH", `/shows/615/characters/${roleId}`, {
      references: { tvdb_character_id: tvdbCharacterId },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ tvdb_character_id: tvdbCharacterId });
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "api_update_show_character_references",
      expect.objectContaining({ p_references: { tvdb_character_id: tvdbCharacterId } }),
    );
  });

  it("refuses another medium's reference and returns 404 for another show's character", async () => {
    const igdb = await call("PATCH", `/shows/615/characters/${roleId}`, {
      references: { igdb_character_id: 5 },
    });
    tables.show_characters = null;
    const missing = await call("PATCH", `/shows/615/characters/${roleId}`, {
      references: { wikidata_qid: "Q1" },
    });

    expect(igdb.status).toBe(422);
    expect(missing.status).toBe(404);
  });
});

describe("PUT /shows/{id}/characters/{characterId}/character", () => {
  const path = `/shows/615/characters/${roleId}/character`;

  it("links, unlinks and creates through the show functions with the role's current version", async () => {
    const link = await call("PUT", path, { character_id: globalId });
    expect(link.status).toBe(200);
    expect(routeMocks.rpc).toHaveBeenLastCalledWith("api_set_show_character_character", {
      p_actor_id: "admin-user",
      p_request_id: requestId,
      p_show_character_id: roleId,
      p_expected_updated_at: roleVersion,
      p_character_id: globalId,
    });

    expect((await call("PUT", path, { character_id: null })).status).toBe(200);
    expect(routeMocks.rpc).toHaveBeenLastCalledWith(
      "api_set_show_character_character",
      expect.objectContaining({ p_character_id: null }),
    );

    expect((await call("PUT", path, { create_character: {} })).status).toBe(200);
    expect(routeMocks.rpc).toHaveBeenLastCalledWith(
      "api_create_character_for_show_character",
      expect.objectContaining({ p_show_character_id: roleId }),
    );
  });

  it("returns 404 for a show character of another show and 422 for a missing DubbingBase character", async () => {
    tables.characters = null;
    expect((await call("PUT", path, { character_id: globalId })).status).toBe(422);
    tables.show_characters = null;
    expect((await call("PUT", path, { character_id: null })).status).toBe(404);
  });

  it.each([
    ["42501", 403],
    ["55000", 409],
    ["23505", 409],
    ["22023", 422],
  ])("maps database error %s to HTTP %i", async (code, status) => {
    routeMocks.rpc.mockResolvedValue({ data: null, error: { code } });

    expect((await call("PUT", path, { character_id: null })).status).toBe(status);
  });
});

describe("PUT /shows/{id}/cast/{creditId}/character", () => {
  const castPath = `/shows/615/cast/${creditId}/character`;
  const link = (body: unknown, path = castPath) => call("PUT", path, body);

  it("links a credit that already has a show character and returns the credit", async () => {
    const response = await link({ character_id: globalId });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      show_character_id: roleId,
      tmdb_credit_id: creditId,
      character_id: globalId,
      tmdb_person_id: personId,
      person_name: "Billy West",
      character: "Philip J. Fry",
    });
    expect(routeMocks.fetchMediaCredits).toHaveBeenCalledWith("tv", 615, "en-US");
    expect(routeMocks.rpc).toHaveBeenCalledExactlyOnceWith("api_set_show_character_character", {
      p_actor_id: "admin-user",
      p_request_id: requestId,
      p_show_character_id: roleId,
      p_expected_updated_at: roleVersion,
      p_character_id: globalId,
    });
  });

  it("registers the show character first, under a request id derived from the key", async () => {
    tables.show_characters = null;
    routeMocks.rpc.mockImplementation(async (name: string) => ({
      data: name === "api_create_show_character" ? { ...role, created: true } : linkedRole,
      error: null,
    }));

    expect((await link({ character_id: globalId })).status).toBe(200);
    await link({ character_id: globalId });

    const [created, linked] = routeMocks.rpc.mock.calls;
    expect(created?.[0]).toBe("api_create_show_character");
    expect(created?.[1]).toMatchObject({
      p_tmdb_show_id: 615,
      p_name: "Philip J. Fry",
      p_tmdb_credit_id: creditId,
    });
    expect(created?.[1].p_request_id).not.toBe(requestId);
    expect(linked?.[1]).toMatchObject({ p_request_id: requestId, p_show_character_id: roleId });
    expect(routeMocks.rpc.mock.calls[2]?.[1].p_request_id).toBe(created?.[1].p_request_id);
  });

  it("finds the role among a person's several characters", async () => {
    tables.show_characters = null;
    routeMocks.rpc.mockImplementation(async (name: string) => ({
      data:
        name === "api_create_show_character"
          ? { ...role, name: "Professor Farnsworth", created: true }
          : linkedRole,
      error: null,
    }));

    const response = await link(
      { character_id: globalId },
      "/shows/615/cast/5256c8c219c2956ff604858c/character",
    );

    expect(await response.json()).toMatchObject({
      tmdb_person_id: personId,
      character: "Professor Farnsworth",
    });
    expect(routeMocks.rpc.mock.calls[0]?.[1]).toMatchObject({
      p_tmdb_credit_id: "5256c8c219c2956ff604858c",
    });
  });

  it("returns 404 for a credit that is not in this show, a bad id, and an unlink with no role", async () => {
    expect(
      (await link({ character_id: null }, "/shows/615/cast/ffffffffffffffffffffffff/character"))
        .status,
    ).toBe(404);
    // A movie cast id (digits) is not a show credit.
    expect((await link({ character_id: null }, "/shows/615/cast/40/character")).status).toBe(404);
    tables.show_characters = null;
    expect((await link({ character_id: null })).status).toBe(404);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("refuses a missing character before registering a show character, and reports TMDB problems", async () => {
    tables.show_characters = null;
    tables.characters = null;
    expect((await link({ character_id: globalId })).status).toBe(422);
    expect(routeMocks.rpc).not.toHaveBeenCalled();

    routeMocks.fetchMediaCredits.mockResolvedValue({
      cast: [{ id: 5, name: "A", roles: [{ credit_id: creditId, character: " " }] }],
    });
    expect((await link({ character_id: null })).status).toBe(422);
    routeMocks.fetchMediaCredits.mockRejectedValue(new Error("down"));
    expect((await link({ character_id: null })).status).toBe(502);
  });

  it("still takes a movie's cast_id on movies only", async () => {
    tables.media = { id: 5680, kind: "movie", content_id: 234004 };
    const credit = await call("PUT", `/movies/234004/cast/${creditId}/character`, {
      character_id: null,
    });
    expect(credit.status).toBe(404);
  });
});

describe("GET /shows/{id}/characters", () => {
  it("shows the show characters with their link, on the entry of the credits that voice them", async () => {
    tables.dubbing_projects = [{ id: 71, language: "fr-FR", media: show }];
    tables.work = [
      {
        dubbing_project_id: 71,
        character_name: "Philip J. Fry",
        game_character_id: null,
        movie_character_id: null,
        show_character_id: roleId,
      },
      {
        dubbing_project_id: 71,
        // Credits of a role are one entry whatever name they were written under.
        character_name: "Fry",
        game_character_id: null,
        movie_character_id: null,
        show_character_id: roleId,
      },
      {
        dubbing_project_id: 71,
        character_name: "Leela",
        game_character_id: null,
        movie_character_id: null,
        show_character_id: null,
      },
    ];
    tables.show_characters = [
      {
        id: roleId,
        name: "Philip J. Fry",
        tmdb_credit_id: creditId,
        tvdb_character_id: null,
        wikidata_qid: null,
        character_id: globalId,
        media: show,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Zoidberg",
        tmdb_credit_id: null,
        tvdb_character_id: null,
        wikidata_qid: null,
        character_id: null,
        media: show,
      },
    ];

    const response = await call("GET", "/shows/615/characters");

    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual([
      expect.objectContaining({ name: "Leela", show_character_id: null, credits: 1 }),
      expect.objectContaining({
        name: "Philip J. Fry",
        show_character_id: roleId,
        tmdb_credit_id: creditId,
        character_id: globalId,
        movie_character_id: null,
        credits: 2,
      }),
      expect.objectContaining({
        name: "Zoidberg",
        show_character_id: "22222222-2222-4222-8222-222222222222",
        credits: 0,
      }),
    ]);
  });
});
