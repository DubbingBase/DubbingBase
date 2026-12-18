import { createApp, createError, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("../auth", () => ({ requireUser: routeMocks.requireUser }));
vi.mock("../db/client", () => ({
  useSupabaseAdmin: () => ({ rpc: routeMocks.rpc }),
}));

let handler: typeof import("../../api/get-random-task.post").default;
let getHandler: typeof import("../../api/get-random-task.get").default;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  handler = (await import("../../api/get-random-task.post")).default;
  getHandler = (await import("../../api/get-random-task.get")).default;
});

beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.requireUser.mockReturnValue({ id: "user-1" });
});

afterAll(() => vi.unstubAllGlobals());

async function postPayload(payload: unknown): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => handler(event)),
  );
  return await toWebHandler(app)(
    new Request("http://localhost/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
}

async function getRequest(): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => getHandler(event)),
  );
  return await toWebHandler(app)(new Request("http://localhost/"));
}

describe("POST /api/get-random-task", () => {
  it("does not acquire a claim through GET", async () => {
    const response = await getRequest();

    expect(response.status).toBe(405);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("requires an authenticated user", async () => {
    routeMocks.requireUser.mockImplementation(() => {
      throw createError({ statusCode: 401, message: "Unauthorized" });
    });

    const response = await postPayload({ category: "enrich_voice_actor" });

    expect(response.status).toBe(401);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects invalid categories without requesting a claim", async () => {
    const response = await postPayload({ category: "unknown" });

    expect(response.status).toBe(400);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("resolves an any request to the concrete category returned by the database", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: [
        {
          task: { id: 3, logo_url: null },
          category: "enrich_studio",
          claim_id: "claim-2",
          expires_at: "2026-10-14T18:37:00.000Z",
        },
      ],
      error: null,
    });

    const response = await postPayload({ category: "any" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      task: { id: 3, logo_url: null },
      category: "enrich_studio",
      claimId: "claim-2",
      expiresAt: "2026-10-14T18:37:00.000Z",
    });
    expect(routeMocks.rpc).toHaveBeenCalledWith("claim_gamification_task_retry_safe", {
      p_category: "any",
      p_user_id: "user-1",
    });
  });

  it("returns the opaque claim details from the atomic database acquisition", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: [
        {
          task: { id: 7, bio: null },
          category: "enrich_voice_actor",
          claim_id: "opaque-id",
          expires_at: "2026-10-14T18:37:00.000Z",
        },
      ],
      error: null,
    });

    const response = await postPayload({ category: "enrich_voice_actor" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      task: { id: 7, bio: null },
      category: "enrich_voice_actor",
      claimId: "opaque-id",
      expiresAt: "2026-10-14T18:37:00.000Z",
    });
    expect(routeMocks.rpc).toHaveBeenCalledWith("claim_gamification_task_retry_safe", {
      p_category: "enrich_voice_actor",
      p_user_id: "user-1",
    });
  });

  it("uses the skip RPC only when an owned claim ID is provided", async () => {
    const skipClaimId = "11111111-1111-4111-8111-111111111111";
    routeMocks.rpc.mockResolvedValue({
      data: [
        {
          task: { id: 8, bio: null },
          category: "enrich_voice_actor",
          claim_id: "22222222-2222-4222-8222-222222222222",
          expires_at: "2026-10-14T18:37:00.000Z",
        },
      ],
      error: null,
    });

    const response = await postPayload({
      category: "enrich_voice_actor",
      skipClaimId,
    });

    expect(response.status).toBe(200);
    expect(routeMocks.rpc).toHaveBeenCalledWith("skip_gamification_task_retry_safe", {
      p_category: "enrich_voice_actor",
      p_user_id: "user-1",
      p_skip_claim_id: skipClaimId,
    });
  });

  it("forwards the contributor's recently skipped profiles to the claim and skip RPCs", async () => {
    const excluded = ["enrich_voice_actor:12", "enrich_studio:3"];
    routeMocks.rpc.mockResolvedValue({
      data: [
        {
          task: { id: 9, bio: null },
          category: "enrich_voice_actor",
          claim_id: "33333333-3333-4333-8333-333333333333",
          expires_at: "2026-10-14T18:37:00.000Z",
        },
      ],
      error: null,
    });

    await postPayload({ category: "any", excluded });
    expect(routeMocks.rpc).toHaveBeenLastCalledWith("claim_gamification_task_retry_safe", {
      p_category: "any",
      p_user_id: "user-1",
      p_excluded_entities: excluded,
    });

    const skipClaimId = "11111111-1111-4111-8111-111111111111";
    await postPayload({ category: "any", skipClaimId, excluded });
    expect(routeMocks.rpc).toHaveBeenLastCalledWith("skip_gamification_task_retry_safe", {
      p_category: "any",
      p_user_id: "user-1",
      p_skip_claim_id: skipClaimId,
      p_excluded_entities: excluded,
    });
  });

  it.each([
    ["a non-array", "enrich_studio:3"],
    ["an entry with another category", ["enrich_movie:3"]],
    ["a non-numeric id", ["enrich_studio:abc"]],
    ["an entry that is not a string", [3]],
    ["more than 200 entries", Array.from({ length: 201 }, (_, id) => `enrich_studio:${id + 1}`)],
  ])("rejects %s as the excluded profiles", async (_label, excluded) => {
    const response = await postPayload({ category: "any", excluded });

    expect(response.status).toBe(400);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("preserves all four response keys when no task can be claimed", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: [
        {
          task: null,
          category: "enrich_studio",
          claim_id: null,
          expires_at: null,
        },
      ],
      error: null,
    });

    const response = await postPayload({ category: "enrich_studio" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      task: null,
      category: "enrich_studio",
      claimId: null,
      expiresAt: null,
    });
  });

  it("does not reveal database failures as a successful no-task response", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: null,
      error: new Error("database unavailable"),
    });

    const response = await postPayload({ category: "enrich_studio" });

    expect(response.status).toBe(500);
    expect(await response.json()).not.toEqual({
      task: null,
      category: "enrich_studio",
      claimId: null,
      expiresAt: null,
    });
  });

  it("serves the answer categories and accepts their task keys as exclusions", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: [{ task: null, category: "report_duplicate_actor", claim_id: null, expires_at: null }],
      error: null,
    });
    const excluded = [
      "report_duplicate_actor:12:34",
      "localize_character:123e4567-e89b-42d3-a456-426614174000",
      "assign_project_studio:56",
    ];
    const response = await postPayload({ category: "report_duplicate_actor", excluded });
    expect(response.status).toBe(200);
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "claim_gamification_task_retry_safe",
      expect.objectContaining({ p_excluded_entities: excluded }),
    );
  });

  it.each(["made_up:1", "report_duplicate_actor:12:", "localize_character:not-a-uuid"])(
    "rejects the exclusion %s",
    async (entry) => {
      const response = await postPayload({ category: "any", excluded: [entry] });
      expect(response.status).toBe(400);
      expect(routeMocks.rpc).not.toHaveBeenCalled();
    },
  );
});
