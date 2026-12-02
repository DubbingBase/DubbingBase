import {
  createApp,
  createError,
  createRouter,
  getHeader,
  getRouterParam,
  readBody,
  setHeader,
  toWebHandler,
} from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiScope } from "../../../shared/api-scopes";
import { operationFor } from "./define";
import publicPreview from "../../api/v1/voice-actors/[id]/merge-preview.post";
import publicApply, { route as mergeRoute } from "../../api/v1/voice-actors/[id]/merge.post";
import candidates from "../../api/v1/voice-actors/[id]/duplicate-candidates.get";
import adminPreview from "../../api/admin/voice-actors/[id]/merge-preview.post";
import adminApply from "../../api/admin/voice-actors/[id]/merge.post";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  requireAdmin: vi.fn(),
  rpc: vi.fn(),
  notifyContributionEdit: vi.fn(),
}));

vi.mock("./tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tokens")>()),
  authenticateApiToken: mocks.auth,
}));
vi.mock("../auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("../db/client", () => ({ useSupabaseAdmin: () => ({ rpc: mocks.rpc }) }));
vi.mock("../notifications/contribution", () => ({
  notifyContributionEdit: mocks.notifyContributionEdit,
}));

const router = createRouter();
router.post("/v1/:id/merge-preview", publicPreview);
router.post("/v1/:id/merge", publicApply);
router.get("/v1/:id/duplicate-candidates", candidates);
router.post("/admin/:id/merge-preview", adminPreview);
router.post("/admin/:id/merge", adminApply);
const handle = toWebHandler(createApp().use(router));

const key = "11111111-1111-4111-8111-111111111111";
const token = "a".repeat(64);
const input = {
  duplicateIds: [87],
  previewToken: token,
  fieldSources: { bio: 87 },
  reason: "Verified",
};
const effects = { creditsToMove: 3, creditsToConsolidate: 1, creditConflicts: 0 };
const receipt = {
  keepId: 42,
  mergedIds: [87],
  mergedCount: 1,
  auditId: key,
  effects,
  replayed: false,
};

beforeAll(() => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("getHeader", getHeader);
  vi.stubGlobal("getRouterParam", getRouterParam);
  vi.stubGlobal("readBody", readBody);
  vi.stubGlobal("setHeader", setHeader);
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.resetAllMocks();
  allow(["voice-actors:read", "voice-actors:merge"]);
  mocks.requireAdmin.mockResolvedValue({ id: "admin-user" });
});

function allow(scopes: ApiScope[]) {
  mocks.auth.mockResolvedValue({ tokenId: "token", userId: "admin-user", scopes });
}

function post(path: string, body: unknown, requestKey: string | null = key) {
  const headers = { "content-type": "application/json", authorization: "Bearer dbk_live_test" };
  return handle(
    new Request(`http://localhost/${path}`, {
      method: "POST",
      headers: requestKey ? { ...headers, "idempotency-key": requestKey } : headers,
      body: JSON.stringify(body),
    }),
  );
}

describe("voice actor merge routes", () => {
  it("uses the same preview RPC for session and bearer callers", async () => {
    const preview = {
      keepId: 42,
      previewToken: token,
      actors: [],
      fields: [],
      blockers: [],
      effects,
    };
    mocks.rpc.mockResolvedValue({ data: preview, error: null });

    for (const prefix of ["v1", "admin"]) {
      const result = await post(`${prefix}/42/merge-preview`, { duplicateIds: [87] });
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual(preview);
    }
    expect(mocks.rpc.mock.calls).toEqual([
      ["preview_voice_actor_merge", { p_keep_id: 42, p_other_ids: [87] }],
      ["preview_voice_actor_merge", { p_keep_id: 42, p_other_ids: [87] }],
    ]);
  });

  it("uses the same apply RPC and parameters for session and bearer callers", async () => {
    mocks.rpc.mockResolvedValue({ data: receipt, error: null });

    for (const [prefix, origin] of [
      ["v1", "api"],
      ["admin", "website"],
    ]) {
      const result = await post(`${prefix}/42/merge`, input);
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual(receipt);
      expect(mocks.rpc).toHaveBeenLastCalledWith("apply_voice_actor_merge", {
        p_user_id: "admin-user",
        p_request_id: key,
        p_keep_id: 42,
        p_other_ids: [87],
        p_preview_token: token,
        p_field_sources: { bio: 87 },
        p_reason: "Verified",
        p_origin: origin,
      });
    }
  });

  it("requires the merge scope and an explicit idempotency key before writing", async () => {
    allow(["voice-actors:read", "voice-actors:update"]);
    expect((await post("v1/42/merge", input)).status).toBe(403);
    allow(["voice-actors:merge"]);
    expect((await post("v1/42/merge", input, null)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
    const operation = operationFor(mergeRoute.docs, {});
    expect(
      operation.parameters.find((parameter) => parameter.name === "Idempotency-Key")?.required,
    ).toBe(true);
    expect(operation.responses[422]).toBeDefined();
  });

  it.each([
    ["PT412", 409, "stale_merge_preview"],
    ["PT409", 409, "merge_blocked"],
    ["PT423", 409, "idempotency_key_reused"],
    ["PT422", 422, "invalid_field_sources"],
  ])("returns a stable error for %s", async (code, status, apiCode) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message: "Merge error" } });
    const result = await post("v1/42/merge", input);
    expect(result.status).toBe(status);
    expect(await result.json()).toMatchObject({ error: { code: apiCode } });
  });

  it("returns a replayed receipt without sending a second notification", async () => {
    mocks.rpc.mockResolvedValue({ data: { ...receipt, replayed: true }, error: null });
    const result = await post("v1/42/merge", input);
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ replayed: true });
    expect(mocks.notifyContributionEdit).not.toHaveBeenCalled();
  });

  it("limits candidate discovery and accepts existing bigint-backed IDs", async () => {
    mocks.rpc.mockResolvedValue({
      data: { actorId: 2147484500, candidates: [], truncated: false },
      error: null,
    });
    const response = await handle(
      new Request("http://localhost/v1/2147484500/duplicate-candidates?limit=5", {
        headers: { authorization: "Bearer dbk_live_test" },
      }),
    );
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("find_voice_actor_duplicate_candidates", {
      p_id: 2147484500,
      p_limit: 5,
    });
  });
});
