import { createApp, createRouter, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  authenticateApiToken: vi.fn(),

  rpc: vi.fn(),
  useSupabaseAdmin: vi.fn(),
}));

vi.mock("../api-v1/tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-v1/tokens")>()),
  authenticateApiToken: routeMocks.authenticateApiToken,
}));
vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));

let handle: (request: Request) => Promise<Response>;
beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  const { default: contribute } =
    await import("../../api/v1/projects/[projectId]/casting/contribute.post");
  const router = createRouter();
  router.post("/projects/:projectId/casting/contribute", contribute);
  const app = createApp();
  app.use(router);
  handle = toWebHandler(app);
});
beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.useSupabaseAdmin.mockReturnValue({ rpc: routeMocks.rpc });
});
afterAll(() => vi.unstubAllGlobals());

function request(path: string, method: string, body?: unknown, keyed = true): Promise<Response> {
  const headers: Record<string, string> = { authorization: "Bearer dbk_live_test" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (keyed && method !== "GET")
    headers["idempotency-key"] = "11111111-1111-4111-8111-111111111111";
  return handle(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

describe("API v1 dubbing projects", () => {
  it("previews sourced casting by default and refuses destructive fields", async () => {
    const path = "/projects/71/casting/contribute";
    const body = {
      operation: "add",
      voice_actor_id: 22,
      character_name: "Guide",
      source_url: "https://example.org/cast",
    };
    routeMocks.authenticateApiToken.mockResolvedValue({
      tokenId: "dedicated",
      userId: "editor",
      scopes: ["projects:create"],
      trustedIssued: true,
    });
    expect((await request(path, "POST", body)).status).toBe(403);
    routeMocks.authenticateApiToken.mockResolvedValue({
      tokenId: "dedicated",
      userId: "editor",
      scopes: ["casting:contribute"],
      trustedIssued: true,
    });
    routeMocks.rpc.mockResolvedValue({
      data: { action: "add", work_id: null, preview: true, replayed: false },
      error: null,
    });
    expect((await request(path, "POST", body, false)).status).toBe(200);
    expect((await request(path + "?dry_run=false", "POST", body, false)).status).toBe(400);
    expect(routeMocks.rpc).toHaveBeenLastCalledWith(
      "api_contribute_casting",
      expect.objectContaining({
        p_token: "dedicated",
        p_actor: "editor",
        p_preview: true,
        p_project: 71,
      }),
    );
    expect((await request(path, "POST", { ...body, cast_rank: 1 })).status).toBe(400);

    expect((await request(path + "?dry_run=false", "POST", body)).status).toBe(200);
    expect(routeMocks.rpc).toHaveBeenLastCalledWith(
      "api_contribute_casting",
      expect.objectContaining({ p_preview: false }),
    );

    const correction = {
      operation: "correct",
      work_id: 17,
      expected_updated_at: "2026-12-01T10:00:00.123456Z",
      performance: "chant",
      source_url: "https://example.org/cast",
    };
    routeMocks.rpc.mockResolvedValue({
      data: { action: "correct", work_id: 17, preview: false, replayed: false },
      error: null,
    });
    expect((await request(path + "?dry_run=false", "POST", correction)).status).toBe(200);
    expect(routeMocks.rpc).toHaveBeenLastCalledWith(
      "api_contribute_casting",
      expect.objectContaining({ p_body: correction, p_preview: false }),
    );
  });
});
