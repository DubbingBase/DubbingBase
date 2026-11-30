import { createApp, createError, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  useSupabaseAdmin: vi.fn(),
  id: String("11111111-1111-4111-8111-111111111111"),
}));

vi.mock("../auth", () => ({ requireAdmin: routeMocks.requireAdmin }));
vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));

let linkRole: typeof import("../../api/game-characters/[id]/character.put").default;
let createForRole: typeof import("../../api/game-characters/[id]/character.post").default;
let updateNames: typeof import("../../api/characters/[id].patch").default;
type Handler = typeof linkRole | typeof createForRole | typeof updateNames;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("getRouterParam", () => routeMocks.id);
  vi.stubGlobal("readBody", readBody);
  linkRole = (await import("../../api/game-characters/[id]/character.put")).default;
  createForRole = (await import("../../api/game-characters/[id]/character.post")).default;
  updateNames = (await import("../../api/characters/[id].patch")).default;
});

afterAll(() => vi.unstubAllGlobals());

const requestId = "33333333-3333-4333-8333-333333333333";
const characterId = "44444444-4444-4444-8444-444444444444";
const expected = "2026-11-30T10:00:00Z";
const ok = [
  {
    game_character_id: routeMocks.id,
    character_id: characterId,
    updated_at: "2026-11-30T10:01:00Z",
    audit_log_id: "55555555-5555-4555-8555-555555555555",
    replayed: false,
  },
];

function mockRpc(result: { data: unknown; error: { code: string } | null }) {
  const rpc = vi.fn(async () => result);
  routeMocks.useSupabaseAdmin.mockReturnValue({ rpc });
  return rpc;
}

async function send(handler: Handler, body: unknown): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => handler(event)),
  );
  return toWebHandler(app)(
    new Request("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.id = "11111111-1111-4111-8111-111111111111";
  routeMocks.requireAdmin.mockReturnValue({ id: "admin-1" });
});

describe("PUT /api/game-characters/[id]/character", () => {
  const body = { request_id: requestId, expected_updated_at: expected, character_id: characterId };

  it("links, moves and unlinks through the controlled function as the admin", async () => {
    const rpc = mockRpc({ data: ok, error: null });

    expect((await send(linkRole, body)).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("set_game_character_character", {
      p_actor_id: "admin-1",
      p_request_id: requestId,
      p_game_character_id: routeMocks.id,
      p_expected_updated_at: expected,
      p_character_id: characterId,
    });

    expect((await send(linkRole, { ...body, character_id: null })).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith(
      "set_game_character_character",
      expect.objectContaining({ p_character_id: null }),
    );
  });

  it.each([
    ["a missing character_id", { request_id: requestId, expected_updated_at: expected }],
    ["a malformed character id", { ...body, character_id: "x" }],
    ["an unknown field", { ...body, igdb_character_id: 4 }],
    ["a bad timestamp", { ...body, expected_updated_at: "nope" }],
  ])("rejects %s before any write", async (_label, invalid) => {
    const rpc = mockRpc({ data: ok, error: null });

    expect((await send(linkRole, invalid)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["42501", 403],
    ["55000", 409],
    ["23505", 409],
    ["23503", 422],
    ["22008", 422],
    ["XX000", 500],
  ])("maps database error %s to HTTP %i", async (code, status) => {
    mockRpc({ data: null, error: { code } });

    expect((await send(linkRole, body)).status).toBe(status);
  });
});

describe("POST /api/game-characters/[id]/character", () => {
  it("creates and links, defaulting the name to the role's when none is sent", async () => {
    const rpc = mockRpc({ data: ok, error: null });
    const base = { request_id: requestId, expected_updated_at: expected };

    expect((await send(createForRole, base)).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith("create_character_for_game_character", {
      p_actor_id: "admin-1",
      p_request_id: requestId,
      p_game_character_id: routeMocks.id,
      p_expected_updated_at: expected,
    });

    expect((await send(createForRole, { ...base, name: "Batman" })).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith(
      "create_character_for_game_character",
      expect.objectContaining({ p_name: "Batman" }),
    );
    expect((await send(createForRole, { ...base, name: "  " })).status).toBe(400);
  });

  it("reports a stale role as a conflict", async () => {
    mockRpc({ data: null, error: { code: "55000" } });

    expect(
      (await send(createForRole, { request_id: requestId, expected_updated_at: expected })).status,
    ).toBe(409);
  });
});

describe("PATCH /api/characters/[id]", () => {
  const base = { request_id: requestId, expected_updated_at: expected };

  it("sends only the fields that were given", async () => {
    const rpc = mockRpc({
      data: [{ ...ok[0], character_id: characterId }],
      error: null,
    });

    expect((await send(updateNames, { ...base, name: "Batman" })).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith("update_character_names", {
      p_actor_id: "admin-1",
      p_request_id: requestId,
      p_character_id: routeMocks.id,
      p_expected_updated_at: expected,
      p_name: "Batman",
    });

    expect((await send(updateNames, { ...base, localized_names: { fr: "Homère" } })).status).toBe(
      200,
    );
    expect(rpc).toHaveBeenLastCalledWith(
      "update_character_names",
      expect.objectContaining({ p_localized_names: { fr: "Homère" } }),
    );
  });

  it.each([
    ["no field to change", base],
    ["a blank name", { ...base, name: " " }],
    ["a non-text label", { ...base, localized_names: { fr: 4 } }],
  ])("rejects %s", async (_label, invalid) => {
    const rpc = mockRpc({ data: ok, error: null });

    expect((await send(updateNames, invalid)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});
