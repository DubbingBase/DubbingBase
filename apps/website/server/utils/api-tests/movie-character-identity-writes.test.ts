import { createApp, createError, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  useSupabaseAdmin: vi.fn(),
  id: String("11111111-1111-4111-8111-111111111111"),
}));

vi.mock("../auth", () => ({ requireAdmin: routeMocks.requireAdmin }));
vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));

let linkRole: typeof import("../../api/movie-characters/[id]/character.put").default;
let createForRole: typeof import("../../api/movie-characters/[id]/character.post").default;
type Handler = typeof linkRole | typeof createForRole;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("getRouterParam", () => routeMocks.id);
  vi.stubGlobal("readBody", readBody);
  linkRole = (await import("../../api/movie-characters/[id]/character.put")).default;
  createForRole = (await import("../../api/movie-characters/[id]/character.post")).default;
});

afterAll(() => vi.unstubAllGlobals());

const requestId = "33333333-3333-4333-8333-333333333333";
const characterId = "44444444-4444-4444-8444-444444444444";
const expected = "2026-11-30T10:00:00Z";
const linked = {
  movie_character_id: "11111111-1111-4111-8111-111111111111",
  name: "Ratchet",
  character_id: characterId,
  updated_at: "2026-11-30T10:01:00Z",
  created: false,
};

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

describe("PUT /api/movie-characters/[id]/character", () => {
  const body = { request_id: requestId, expected_updated_at: expected, character_id: characterId };

  it("links and unlinks a movie role through the controlled function as the admin", async () => {
    const rpc = mockRpc({ data: linked, error: null });

    const response = await send(linkRole, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      movie_character_id: routeMocks.id,
      character_id: characterId,
      updated_at: linked.updated_at,
    });
    expect(rpc).toHaveBeenCalledWith("api_set_movie_character_character", {
      p_actor_id: "admin-1",
      p_request_id: requestId,
      p_movie_character_id: routeMocks.id,
      p_expected_updated_at: expected,
      p_character_id: characterId,
    });

    mockRpc({ data: { ...linked, character_id: null }, error: null });
    const unlinked = await send(linkRole, { ...body, character_id: null });
    expect(unlinked.status).toBe(200);
    expect((await unlinked.json()).character_id).toBeNull();
  });

  it.each([
    ["a missing character_id", { request_id: requestId, expected_updated_at: expected }],
    ["a malformed character id", { ...body, character_id: "x" }],
    ["an unknown field", { ...body, tmdb_cast_id: 4 }],
    ["a bad timestamp", { ...body, expected_updated_at: "nope" }],
  ])("rejects %s before any write", async (_label, invalid) => {
    const rpc = mockRpc({ data: linked, error: null });

    expect((await send(linkRole, invalid)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["42501", 403],
    ["55000", 409],
    ["23505", 409],
    ["23503", 422],
    ["XX000", 500],
  ])("maps database error %s to HTTP %i", async (code, status) => {
    mockRpc({ data: null, error: { code } });

    expect((await send(linkRole, body)).status).toBe(status);
  });
});

describe("POST /api/movie-characters/[id]/character", () => {
  const base = { request_id: requestId, expected_updated_at: expected };

  it("creates and links, defaulting the name to the role's when none is sent", async () => {
    const rpc = mockRpc({ data: { ...linked, created: true }, error: null });

    const response = await send(createForRole, base);
    expect(response.status).toBe(200);
    expect((await response.json()).character_id).toBe(characterId);
    expect(rpc).toHaveBeenLastCalledWith("api_create_character_for_movie_character", {
      p_actor_id: "admin-1",
      p_request_id: requestId,
      p_movie_character_id: routeMocks.id,
      p_expected_updated_at: expected,
    });

    expect((await send(createForRole, { ...base, name: "Ratchet" })).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith(
      "api_create_character_for_movie_character",
      expect.objectContaining({ p_name: "Ratchet" }),
    );
    expect((await send(createForRole, { ...base, name: "  " })).status).toBe(400);
  });

  it("reports a stale role as a conflict", async () => {
    mockRpc({ data: null, error: { code: "55000" } });

    expect((await send(createForRole, base)).status).toBe(409);
  });
});
