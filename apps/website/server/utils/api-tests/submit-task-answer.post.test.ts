import { createApp, createError, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  rpc: vi.fn(),
  maybeSingle: vi.fn(),
  checkExternalId: vi.fn(),
  invalidateKnownContentIds: vi.fn(),
}));

vi.mock("../auth", () => ({ requireUser: routeMocks.requireUser }));
vi.mock("../contribution/external-id-check", () => ({
  checkExternalId: routeMocks.checkExternalId,
}));
vi.mock("../db/known-content-ids", () => ({
  invalidateKnownContentIds: routeMocks.invalidateKnownContentIds,
}));
vi.mock("../db/client", () => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: routeMocks.maybeSingle,
  };
  return { useSupabaseAdmin: () => ({ rpc: routeMocks.rpc, from: () => query }) };
});

let handler: typeof import("../../api/submit-task-answer.post").default;
const claimId = "123e4567-e89b-42d3-a456-426614174000";

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  handler = (await import("../../api/submit-task-answer.post")).default;
});

beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.requireUser.mockReturnValue({ id: "user-1" });
  routeMocks.rpc.mockResolvedValue({
    data: [
      {
        result_status: "submitted",
        result_points: 2,
        result_decision: "pending",
        result_category: "confirm_work_credit",
        result_applied: false,
      },
    ],
    error: null,
  });
});

afterAll(() => vi.unstubAllGlobals());

async function post(payload: unknown): Promise<Response> {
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

const rpcResult = (fields: Record<string, unknown>) => ({
  data: [
    {
      result_status: "submitted",
      result_points: 0,
      result_decision: "pending",
      result_category: "confirm_work_credit",
      result_applied: false,
      ...fields,
    },
  ],
  error: null,
});

describe("POST /api/submit-task-answer", () => {
  it("requires an authenticated user", async () => {
    routeMocks.requireUser.mockImplementation(() => {
      throw createError({ statusCode: 401, message: "Unauthorized" });
    });
    expect((await post({ claimId, answer: { answer: "yes" } })).status).toBe(401);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    [{ claimId: "nope", answer: { answer: "yes" } }],
    [{ claimId, answer: {} }],
    [{ claimId, answer: { answer: "yes", extra: true } }],
    // Only the server decides whether an id was verified.
    [{ claimId, answer: { field: "tmdb_id", value: "12", verified: true } }],
    [{ claimId, answer: { field: "tmdb_id", value: "not-an-id" } }],
    [{ claimId, answer: { language: "fra", name: "x" } }],
  ])("rejects a malformed answer without touching the database: %j", async (payload) => {
    expect((await post(payload)).status).toBe(400);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("hands a vote to the database on behalf of the signed-in user", async () => {
    const response = await post({ claimId, answer: { answer: "yes" } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "submitted",
      pointsAwarded: 2,
      decision: "pending",
      applied: false,
    });
    expect(routeMocks.rpc).toHaveBeenCalledWith("submit_contribution_task", {
      p_claim_id: claimId,
      p_user_id: "user-1",
      p_answer: { answer: "yes" },
    });
  });

  it("checks an external id on the server and sends the outcome with it", async () => {
    routeMocks.maybeSingle
      .mockResolvedValueOnce({ data: { entity_id: "42", category: "match_external_id" } })
      .mockResolvedValueOnce({ data: { firstname: "Ada", lastname: "Lovelace" } });
    routeMocks.checkExternalId.mockResolvedValue({
      found: true,
      verified: true,
      foundName: "Ada Lovelace",
    });
    const response = await post({ claimId, answer: { field: "tmdb_id", value: "987" } });
    expect(response.status).toBe(200);
    expect(routeMocks.checkExternalId).toHaveBeenCalledWith("tmdb_id", "987", "Ada Lovelace");
    expect(routeMocks.rpc).toHaveBeenCalledWith("submit_contribution_task", {
      p_claim_id: claimId,
      p_user_id: "user-1",
      p_answer: { field: "tmdb_id", value: "987", verified: true, found_name: "Ada Lovelace" },
    });
  });

  it("refuses an id that does not exist and one that could not be checked", async () => {
    const claim = { data: { entity_id: "42", category: "match_external_id" } };
    const actor = { data: { firstname: "Ada", lastname: "Lovelace" } };
    routeMocks.maybeSingle.mockResolvedValueOnce(claim).mockResolvedValueOnce(actor);
    routeMocks.checkExternalId.mockResolvedValueOnce({ found: false });
    expect((await post({ claimId, answer: { field: "wikidata_id", value: "Q1" } })).status).toBe(
      422,
    );

    routeMocks.maybeSingle.mockResolvedValueOnce(claim).mockResolvedValueOnce(actor);
    routeMocks.checkExternalId.mockRejectedValueOnce(new Error("provider down"));
    expect((await post({ claimId, answer: { field: "wikidata_id", value: "Q1" } })).status).toBe(
      503,
    );
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("does not look an id up for a claim that is not an id task", async () => {
    routeMocks.maybeSingle.mockResolvedValueOnce({
      data: { entity_id: "42", category: "enrich_studio" },
    });
    expect((await post({ claimId, answer: { field: "tmdb_id", value: "5" } })).status).toBe(409);
    expect(routeMocks.checkExternalId).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid_answer", 400],
    ["invalid_claim", 409],
  ])("maps the database status %s to HTTP %i", async (status, httpStatus) => {
    routeMocks.rpc.mockResolvedValue(rpcResult({ result_status: status }));
    expect((await post({ claimId, answer: { answer: "yes" } })).status).toBe(httpStatus);
  });

  it("answers 403 when the account may not contribute", async () => {
    routeMocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "no" } });
    expect((await post({ claimId, answer: { answer: "yes" } })).status).toBe(403);
  });

  it("refreshes the known content ids only when a published credit was decided", async () => {
    const decided = { result_category: "review_wikipedia_credit", result_decision: "decided" };
    routeMocks.rpc.mockResolvedValueOnce(rpcResult({ ...decided, result_applied: true }));
    await post({ claimId, answer: { answer: "123e4567-e89b-42d3-a456-426614174111" } });
    expect(routeMocks.invalidateKnownContentIds).toHaveBeenCalledTimes(1);

    routeMocks.rpc.mockResolvedValueOnce(rpcResult({ ...decided, result_applied: true }));
    await post({ claimId, answer: { answer: "none" } });
    routeMocks.rpc.mockResolvedValueOnce(rpcResult({ ...decided, result_applied: false }));
    await post({ claimId, answer: { answer: "123e4567-e89b-42d3-a456-426614174111" } });
    routeMocks.rpc.mockResolvedValueOnce(rpcResult({ result_category: "confirm_work_credit" }));
    await post({ claimId, answer: { answer: "yes" } });
    expect(routeMocks.invalidateKnownContentIds).toHaveBeenCalledTimes(1);
  });
});
