import { createApp, createRouter, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiScope } from "../../../shared/api-scopes";

const routeMocks = vi.hoisted(() => ({
  authenticateApiToken: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  useSupabaseAdmin: vi.fn(),
}));

vi.mock("../api-v1/tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-v1/tokens")>()),
  authenticateApiToken: routeMocks.authenticateApiToken,
}));
vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));

type QueryResult = { data: unknown; error: null };

class Query implements PromiseLike<QueryResult> {
  constructor(private readonly value: unknown) {}
  select() {
    return this;
  }
  eq() {
    return this;
  }
  maybeSingle() {
    return Promise.resolve({ data: this.value, error: null });
  }
  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve({ data: this.value, error: null }).then(onfulfilled, onrejected);
  }
}

const gameMedia = { id: 601, kind: "video_game", content_id: 1942 };
const roleId = "11111111-1111-4111-8111-111111111111";
const globalId = "22222222-2222-4222-8222-222222222222";
const roleVersion = "2026-11-30T10:00:00+00:00";
const tables: Record<string, unknown> = {};

const linkedRole = {
  game_character_id: roleId,
  name: "The Curator",
  igdb_character_id: null,
  wikidata_qid: null,
  updated_at: "2026-11-30T10:05:00+00:00",
  character_id: globalId,
};

let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  const route = await import("../../api/v1/[type]/[id]/characters/[characterId]/character.put");
  const router = createRouter();
  router.put("/:type/:id/characters/:characterId/character", route.default);
  const app = createApp();
  app.use(router);
  handle = toWebHandler(app);
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(tables)) delete tables[key];
  Object.assign(tables, {
    media: gameMedia,
    game_characters: { id: roleId, updated_at: roleVersion, media: gameMedia },
    characters: { id: globalId },
  });
  routeMocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "admin-user",
    scopes: ["characters:update"] satisfies ApiScope[],
  });
  routeMocks.rpc.mockResolvedValue({ data: { ...linkedRole, created: false }, error: null });
  routeMocks.from.mockImplementation((table: string) => new Query(tables[table] ?? null));
  routeMocks.useSupabaseAdmin.mockImplementation(() => ({
    from: routeMocks.from,
    rpc: routeMocks.rpc,
  }));
});

afterAll(() => vi.unstubAllGlobals());

function put(body: unknown, key = "33333333-3333-4333-8333-333333333333"): Promise<Response> {
  return handle(
    new Request(`http://localhost/games/1942/characters/${roleId}/character`, {
      method: "PUT",
      headers: {
        authorization: "Bearer dbk_live_test",
        "content-type": "application/json",
        "idempotency-key": key,
      },
      body: JSON.stringify(body),
    }),
  );
}

describe("PUT /games/{id}/characters/{characterId}/character", () => {
  it("links to an existing DubbingBase character with the role's current version", async () => {
    const response = await put({ character_id: globalId });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ character_id: globalId, created: false });
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_set_game_character_character", {
      p_actor_id: "admin-user",
      p_request_id: "33333333-3333-4333-8333-333333333333",
      p_game_character_id: roleId,
      p_expected_updated_at: roleVersion,
      p_character_id: globalId,
    });
  });

  it("unlinks with a null character_id", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: { ...linkedRole, character_id: null, created: false },
      error: null,
    });

    const response = await put({ character_id: null });

    expect(response.status).toBe(200);
    expect((await response.json()).character_id).toBeNull();
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "api_set_game_character_character",
      expect.objectContaining({ p_character_id: null }),
    );
    // Unlinking needs no character to exist.
    expect(routeMocks.from).not.toHaveBeenCalledWith("characters");
  });

  it("creates a character and links it, with an optional name", async () => {
    routeMocks.rpc.mockResolvedValue({ data: { ...linkedRole, created: true }, error: null });

    const named = await put({ create_character: { name: "  The Curator " } });
    expect(named.status).toBe(200);
    expect((await named.json()).created).toBe(true);
    expect(routeMocks.rpc).toHaveBeenLastCalledWith("api_create_character_for_game_character", {
      p_actor_id: "admin-user",
      p_request_id: "33333333-3333-4333-8333-333333333333",
      p_game_character_id: roleId,
      p_expected_updated_at: roleVersion,
      p_name: "The Curator",
    });

    await put({ create_character: {} });
    expect(routeMocks.rpc).toHaveBeenLastCalledWith("api_create_character_for_game_character", {
      p_actor_id: "admin-user",
      p_request_id: "33333333-3333-4333-8333-333333333333",
      p_game_character_id: roleId,
      p_expected_updated_at: roleVersion,
    });
  });

  it.each([
    ["neither field", {}],
    ["both fields", { character_id: globalId, create_character: {} }],
    ["a malformed character id", { character_id: "nope" }],
    ["an unknown field", { character_id: globalId, extra: 1 }],
    ["a blank name", { create_character: { name: "  " } }],
  ])("rejects %s before any lookup or write", async (_label, body) => {
    const response = await put(body);

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("returns 404 for a game character that is not in this game", async () => {
    tables.game_characters = null;

    const response = await put({ character_id: globalId });

    expect(response.status).toBe(404);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("returns 422 for a DubbingBase character that does not exist", async () => {
    tables.characters = null;

    const response = await put({ character_id: globalId });

    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe("invalid_reference");
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("requires the characters:update scope", async () => {
    routeMocks.authenticateApiToken.mockResolvedValue({
      tokenId: "token",
      userId: "admin-user",
      scopes: ["characters:read"] satisfies ApiScope[],
    });

    expect((await put({ character_id: globalId })).status).toBe(403);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["42501", 403],
    ["22023", 422],
    ["55000", 409],
    ["PT409", 409],
    ["23505", 409],
    ["XX000", 500],
  ])("maps database error %s to HTTP %i", async (code, status) => {
    routeMocks.rpc.mockResolvedValue({ data: null, error: { code } });

    expect((await put({ character_id: globalId })).status).toBe(status);
  });
});
