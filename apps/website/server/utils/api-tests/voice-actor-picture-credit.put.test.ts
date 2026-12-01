import { createApp, createRouter, defineEventHandler, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiScope } from "../../../shared/api-scopes";

const routeMocks = vi.hoisted(() => ({
  authenticateApiToken: vi.fn(),
  useSupabaseAdmin: vi.fn(),
}));

vi.mock("../api-v1/tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-v1/tokens")>()),
  authenticateApiToken: routeMocks.authenticateApiToken,
}));
vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));

let handle: (request: Request) => Promise<Response>;
let rpc: ReturnType<typeof vi.fn>;
let actor: { profile_picture: string | null } | null;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  const route = await import("../../api/v1/voice-actors/[id]/picture/credit.put");
  const router = createRouter();
  router.put("/voice-actors/:id/picture/credit", route.default);
  const app = createApp();
  app.use(router);
  handle = toWebHandler(app);
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.clearAllMocks();
  actor = { profile_picture: "2404/11111111-1111-4111-8111-111111111111.jpg" };
  routeMocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "api-user",
    scopes: ["voice-actors:update"] satisfies ApiScope[],
  });
  rpc = vi.fn(async () => ({ data: "audit-1", error: null }));
  routeMocks.useSupabaseAdmin.mockImplementation(() => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: actor, error: null }) }) }),
    }),
    rpc,
  }));
});

function send(body: unknown) {
  return handle(
    new Request("http://localhost/voice-actors/2404/picture/credit", {
      method: "PUT",
      headers: { authorization: "Bearer dbk_live_test", "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("PUT /voice-actors/{id}/picture/credit", () => {
  it("credits the current photo as the token's account", async () => {
    const response = await send({
      author: " Jane Doe ",
      license: "cc-by-4.0",
      source_url: "https://commons.wikimedia.org/wiki/File:Jane.jpg",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      voice_actor_id: 2404,
      profile_picture: "2404/11111111-1111-4111-8111-111111111111.jpg",
      picture_credit: {
        author: "Jane Doe",
        source_url: "https://commons.wikimedia.org/wiki/File:Jane.jpg",
        license: "cc-by-4.0",
      },
    });
    expect(rpc).toHaveBeenCalledWith("controlled_set_voice_actor_picture_credit", {
      p_actor_id: "api-user",
      p_voice_actor_id: 2404,
      p_expected_picture: "2404/11111111-1111-4111-8111-111111111111.jpg",
      p_author: "Jane Doe",
      p_source_url: "https://commons.wikimedia.org/wiki/File:Jane.jpg",
      p_license: "cc-by-4.0",
    });
  });

  it.each([
    ["no author", { license: "cc0-1.0" }],
    ["an unknown licence", { author: "Jane Doe", license: "all-rights-reserved" }],
    [
      "a source that is not http(s)",
      { author: "Jane Doe", license: "cc0-1.0", source_url: "ftp://x" },
    ],
    ["an unknown field", { author: "Jane Doe", license: "cc0-1.0", path: "other.jpg" }],
  ])("refuses a credit with %s", async (_label, body) => {
    expect((await send(body)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a voice actor without a photo", async () => {
    actor = { profile_picture: null };

    expect((await send({ author: "Jane Doe", license: "cc0-1.0" })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 404 for a voice actor that does not exist", async () => {
    actor = null;

    expect((await send({ author: "Jane Doe", license: "cc0-1.0" })).status).toBe(404);
  });

  it.each([
    ["42501", 403],
    ["40001", 409],
    ["22023", 400],
    ["P0002", 404],
  ])("maps database error %s to HTTP %i", async (code, status) => {
    rpc.mockResolvedValue({ data: null, error: { code } });

    expect((await send({ author: "Jane Doe", license: "cc0-1.0" })).status).toBe(status);
  });
});
