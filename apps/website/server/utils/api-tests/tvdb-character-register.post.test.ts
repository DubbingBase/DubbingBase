import { createApp, createError, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  useSupabaseAdmin: vi.fn(),
}));

vi.mock("../auth", () => ({ requireAdmin: routeMocks.requireAdmin }));
vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));

let register: typeof import("../../api/tvdb-character-register.post").default;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  register = (await import("../../api/tvdb-character-register.post")).default;
});

afterAll(() => vi.unstubAllGlobals());

const requestId = "33333333-3333-4333-8333-333333333333";
const validBody = {
  request_id: requestId,
  media_type: "movie",
  media_id: 969681,
  tvdb_character_id: 68804453,
  name: "Peter Parker",
};

function mockRpc(result: { data: unknown; error: { code: string } | null }) {
  const rpc = vi.fn(async () => result);
  routeMocks.useSupabaseAdmin.mockReturnValue({ rpc });
  return rpc;
}

async function send(body: unknown): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => register(event)),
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
  routeMocks.requireAdmin.mockReturnValue({ id: "admin-1" });
});

describe("POST /api/tvdb-character-register", () => {
  it("registers a film role with its TVDB id through the controlled function as the admin", async () => {
    const rpc = mockRpc({
      data: { movie_character_id: "role-1", updated_at: "2026-12-01T10:00:00Z", created: true },
      error: null,
    });

    const response = await send(validBody);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      kind: "movie",
      role_id: "role-1",
      updated_at: "2026-12-01T10:00:00Z",
      created: true,
    });
    expect(rpc).toHaveBeenCalledWith("api_create_movie_character", {
      p_actor_id: "admin-1",
      p_request_id: requestId,
      p_tmdb_movie_id: 969681,
      p_name: "Peter Parker",
      p_tvdb_character_id: 68804453,
    });
  });

  it("registers a show role through the show function", async () => {
    const rpc = mockRpc({
      data: { show_character_id: "role-2", updated_at: "2026-12-01T10:00:00Z", created: false },
      error: null,
    });

    const response = await send({ ...validBody, media_type: "tv" });

    expect(await response.json()).toMatchObject({
      kind: "show",
      role_id: "role-2",
      created: false,
    });
    expect(rpc).toHaveBeenCalledWith(
      "api_create_show_character",
      expect.objectContaining({ p_tmdb_show_id: 969681, p_tvdb_character_id: 68804453 }),
    );
  });

  it.each([
    ["an unknown field", { ...validBody, character_id: "x" }],
    ["a bad request id", { ...validBody, request_id: "nope" }],
    ["an unsupported media type", { ...validBody, media_type: "video_game" }],
    ["a non-positive TVDB id", { ...validBody, tvdb_character_id: 0 }],
    ["a blank name", { ...validBody, name: "   " }],
    ["a name over 300 characters", { ...validBody, name: "x".repeat(301) }],
  ])("rejects %s without touching the database", async (_label, body) => {
    const rpc = mockRpc({ data: null, error: null });

    const response = await send(body);

    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("tells the admin when the title has no DubbingBase record yet", async () => {
    mockRpc({ data: null, error: { code: "P0002" } });

    const response = await send(validBody);

    expect(response.status).toBe(404);
  });

  it("maps a non-admin database refusal to forbidden", async () => {
    mockRpc({ data: null, error: { code: "42501" } });

    expect((await send(validBody)).status).toBe(403);
  });

  it("does not run anything when the caller is not an admin", async () => {
    routeMocks.requireAdmin.mockRejectedValue(createError({ statusCode: 403 }));
    const rpc = mockRpc({ data: null, error: null });

    expect((await send(validBody)).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
});
