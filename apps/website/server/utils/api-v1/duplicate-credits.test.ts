import {
  createApp,
  createError,
  createRouter,
  getHeader,
  getQuery,
  getRouterParam,
  readBody,
  setHeader,
  toWebHandler,
} from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiScope } from "../../../shared/api-scopes";
import list from "../../api/v1/duplicate-credits/index.get";
import merge from "../../api/v1/duplicate-credits/merge.post";
import adminMerge from "../../api/admin/work-duplicates/merge.post";
import adminList from "../../api/admin/work-duplicates.get";
import deleteCredit from "../../api/v1/[type]/[id]/credits/[workId].delete";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  requireAdmin: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  notifyContributionEdit: vi.fn(),
}));

vi.mock("./tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tokens")>()),
  authenticateApiToken: mocks.auth,
}));
vi.mock("../auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("../db/client", () => ({ useSupabaseAdmin: () => ({ rpc: mocks.rpc, from: mocks.from }) }));
vi.mock("../notifications/contribution", () => ({
  notifyContributionEdit: mocks.notifyContributionEdit,
}));

const router = createRouter();
router.get("/v1/duplicate-credits", list);
router.post("/v1/duplicate-credits/merge", merge);
router.post("/admin/merge", adminMerge);
router.get("/admin/scan", adminList);
router.delete("/v1/:type/:id/credits/:workId", deleteCredit);
const handle = toWebHandler(createApp().use(router));

beforeAll(() => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("getHeader", getHeader);
  vi.stubGlobal("getQuery", getQuery);
  vi.stubGlobal("getRouterParam", getRouterParam);
  vi.stubGlobal("readBody", readBody);
  vi.stubGlobal("setHeader", setHeader);
});
afterAll(() => vi.unstubAllGlobals());

function allow(scopes: ApiScope[]) {
  mocks.auth.mockResolvedValue({ tokenId: "token", userId: "admin-user", scopes });
}
beforeEach(() => {
  vi.resetAllMocks();
  allow(["credits:read", "credits:merge", "credits:delete"]);
  mocks.requireAdmin.mockResolvedValue({ id: "admin-user" });
});

const headers = { "content-type": "application/json", authorization: "Bearer dbk_live_test" };
const post = (body: unknown) =>
  handle(
    new Request("http://localhost/v1/duplicate-credits/merge", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
  );

const work = (id: number) => ({
  id,
  dubbing_project_id: 3,
  created_by: null,
  updated_by: null,
  actor_id: null,
  game_character_id: null,
  movie_character_id: null,
  show_character_id: null,
  voice_actor_id: 7,
  character_name: "Kratos",
  performance: "dialogues",
  status: null,
  reviewed_status: "accepted",
  note: null,
  created_at: null,
  updated_at: "2026-01-01T00:00:00+00:00",
  voteCount: 2,
  upVotes: 1,
  downVotes: 1,
  voiceActor: { id: 7, firstName: "Jane", lastName: "Doe" },
});

describe("GET /duplicate-credits", () => {
  it("maps the duplicate scan to credit groups and a string cursor", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        items: [
          {
            groupId: 10,
            groupSize: 2,
            identity: {
              dubbingProjectId: 3,
              actorId: null,
              voiceActorId: 7,
              roleKey: "name:kratos",
            },
            project: { id: 3, contentId: 140617, contentType: "video_game", language: "fr-FR" },
            works: [work(10), work(11)],
          },
        ],
        nextCursor: 42,
        totalGroups: 9,
      },
      error: null,
    });
    const response = await handle(
      new Request("http://localhost/v1/duplicate-credits?limit=5&after=3", { headers }),
    );
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("find_duplicate_work_groups", {
      p_after_group_id: 3,
      p_limit: 5,
    });
    const body = await response.json();
    expect(body).toMatchObject({ next_cursor: "42", total_groups: 9 });
    expect(body.data[0]).toMatchObject({
      id: 10,
      size: 2,
      language: "fr-FR",
      media_path: "/api/v1/games/140617",
      voice_actor: { id: 7, path: "/api/v1/voice-actors/7" },
    });
    expect(body.data[0].credits.map((credit: { id: number }) => credit.id)).toEqual([10, 11]);
    expect(body.data[0].credits[0].votes).toEqual({ total: 2, up: 1, down: 1 });
  });

  it("needs credits:read", async () => {
    allow(["credits:merge"]);
    const response = await handle(
      new Request("http://localhost/v1/duplicate-credits", { headers }),
    );
    expect(response.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("POST /duplicate-credits/merge", () => {
  const input = { canonical_id: 10, credit_ids: [10, 11], updates: { note: "Merged" } };

  it("runs the shared atomic merge as the token owner and reports it", async () => {
    mocks.rpc.mockResolvedValue({
      data: { canonicalId: 10, mergedIds: [11], preservedVotes: 2, collapsedVotes: 1 },
      error: null,
    });
    const response = await post(input);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      canonical_id: 10,
      merged_ids: [11],
      preserved_votes: 2,
      collapsed_votes: 1,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("merge_work_duplicates_atomic", {
      p_canonical_id: 10,
      p_work_ids: [10, 11],
      p_updates: { note: "Merged" },
      p_admin_id: "admin-user",
    });
    expect(mocks.notifyContributionEdit).toHaveBeenCalledTimes(1);
  });

  it("requires the merge scope", async () => {
    allow(["credits:read", "credits:update"]);
    expect((await post(input)).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["a survivor outside the group", { ...input, canonical_id: 99 }],
    ["a repeated ID", { ...input, credit_ids: [10, 10, 11] }],
    ["a single credit", { ...input, credit_ids: [10] }],
    ["an unknown update field", { ...input, updates: { highlight: true } }],
    ["an unknown performance", { ...input, updates: { performance: "singing" } }],
  ])("rejects %s before writing", async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["PT409", 409, "duplicate_group_changed"],
    ["40001", 409, "duplicate_group_changed"],
    ["22023", 422, "invalid_merge"],
    ["23505", 422, "invalid_merge"],
  ])("maps database error %s to %s", async (code, status, apiCode) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message: "boom" } });
    const response = await post(input);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code: apiCode } });
    expect(mocks.notifyContributionEdit).not.toHaveBeenCalled();
  });
});

describe("admin and API share one code path", () => {
  it("scan: the same RPC call and the same page", async () => {
    mocks.rpc.mockResolvedValue({
      data: { items: [], nextCursor: null, totalGroups: 0 },
      error: null,
    });
    await handle(
      new Request("http://localhost/v1/duplicate-credits?limit=20&after=0", { headers }),
    );
    await handle(new Request("http://localhost/admin/scan?limit=20&after=0", { headers }));
    expect(mocks.rpc.mock.calls[0]).toEqual(mocks.rpc.mock.calls[1]);
  });

  it("merge: the same RPC call, and the same conflict", async () => {
    const result = { canonicalId: 10, mergedIds: [11], preservedVotes: 0, collapsedVotes: 0 };
    mocks.rpc.mockResolvedValue({ data: result, error: null });
    await post({ canonical_id: 10, credit_ids: [10, 11], updates: { note: "x" } });
    const adminResponse = await handle(
      new Request("http://localhost/admin/merge", {
        method: "POST",
        headers,
        body: JSON.stringify({
          canonicalId: 10,
          workIds: [10, 11],
          updates: {
            performance: null,
            status: null,
            reviewed_status: null,
            note: "x",
            character_name: null,
          },
        }),
      }),
    );
    expect(await adminResponse.json()).toEqual(result);
    expect(mocks.rpc.mock.calls[0]?.[0]).toBe(mocks.rpc.mock.calls[1]?.[0]);
    expect(mocks.rpc.mock.calls[0]?.[1]).toMatchObject({
      p_canonical_id: 10,
      p_work_ids: [10, 11],
      p_admin_id: "admin-user",
    });
  });
});

describe("DELETE /{type}/{id}/credits/{workId}", () => {
  const url = "http://localhost/v1/games/140617/credits/55";
  const row = {
    id: 55,
    dubbing_project_id: 3,
    character_name: "Kratos",
    actor_id: null,
    game_character_id: null,
    movie_character_id: null,
    show_character_id: null,
    performance: "dialogues",
    note: null,
    reviewed_status: "accepted",
    updated_at: "2026-01-01T00:00:00+00:00",
    voice_actors: { id: 7, firstname: "Jane", lastname: "Doe" },
    game_character: null,
    dubbing_projects: {
      language: "fr-FR",
      media: { id: 1, kind: "video_game", content_id: 140617 },
    },
  };
  const credit = (data: unknown) =>
    mocks.from.mockReturnValue({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data, error: null }) }),
      }),
    });

  it("deletes through the controlled RPC with the credit's current version", async () => {
    credit(row);
    mocks.rpc.mockResolvedValue({
      data: [{ work_id: 55, audit_log_id: "audit-1", replayed: false }],
      error: null,
    });
    const response = await handle(new Request(url, { method: "DELETE", headers }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: 55, deleted: true, audit_id: "audit-1" });
    expect(mocks.rpc).toHaveBeenCalledWith(
      "delete_voice_actor_work_link",
      expect.objectContaining({
        p_user_id: "admin-user",
        p_work_id: 55,
        p_expected_updated_at: row.updated_at,
      }),
    );
    expect(mocks.notifyContributionEdit).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ id: "admin-user" }),
      expect.objectContaining({
        detail: "Credit removed",
        context: "Jane Doe → Kratos · fr-FR",
        subject: "Game #140617",
        media: expect.objectContaining({ contentType: "video_game", contentId: 140617 }),
        path: "/game/140617?dub=3",
        tone: "removal",
      }),
    );
  });

  it("needs credits:delete and refuses a stale If-Match before writing", async () => {
    credit(row);
    allow(["credits:read", "credits:update"]);
    expect((await handle(new Request(url, { method: "DELETE", headers }))).status).toBe(403);
    allow(["credits:delete"]);
    const stale = await handle(
      new Request(url, { method: "DELETE", headers: { ...headers, "if-match": '"old"' } }),
    );
    expect(stale.status).toBe(412);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("returns 404 for a credit that is gone or belongs to other media", async () => {
    credit(null);
    expect((await handle(new Request(url, { method: "DELETE", headers }))).status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["40001", 412],
    ["P0002", 404],
    ["42501", 403],
  ])("maps database error %s to %i", async (code, status) => {
    credit(row);
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message: "x" } });
    const response = await handle(new Request(url, { method: "DELETE", headers }));
    expect(response.status).toBe(status);
    expect(mocks.notifyContributionEdit).not.toHaveBeenCalled();
  });
});
