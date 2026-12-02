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
  in() {
    return this;
  }
  order() {
    return this;
  }
  range() {
    return this;
  }
  maybeSingle() {
    return Promise.resolve({
      data: Array.isArray(this.value) ? (this.value[0] ?? null) : this.value,
      error: null,
    });
  }
  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve({ data: this.value, error: null }).then(onfulfilled, onrejected);
  }
}

const show = { id: 5680, kind: "tv", content_id: 615 };
const roleId = "11111111-1111-4111-8111-111111111111";
const version = "2026-11-30T10:00:00+00:00";
const tables: Record<string, unknown> = {};

let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  const [sync, patch] = await Promise.all([
    import("../../api/v1/[type]/[id]/credits/sync.post"),
    import("../../api/v1/[type]/[id]/credits/[workId].patch"),
  ]);
  const router = createRouter();
  router.post("/:type/:id/credits/sync", sync.default);
  router.patch("/:type/:id/credits/:workId", patch.default);
  const app = createApp();
  app.use(router);
  handle = toWebHandler(app);
});

const credit = (overrides: Record<string, unknown> = {}) => ({
  id: 9,
  character_name: "Ratchet",
  actor_id: 19506,
  game_character_id: null,
  movie_character_id: null,
  show_character_id: null,
  performance: "dialogues",
  updated_at: version,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(tables)) delete tables[key];
  Object.assign(tables, {
    media: show,
    show_characters: [{ id: roleId, media: show }],
    voice_actors: { id: 41, firstname: "James", lastname: "Arnold Taylor" },
    dubbing_projects: [{ id: 71, language: "fr-FR", media: show }],
    work: [],
  });
  routeMocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "admin-user",
    scopes: ["credits:read", "credits:create", "credits:update"] satisfies ApiScope[],
  });
  routeMocks.from.mockImplementation((table: string) => new Query(tables[table] ?? null));
  routeMocks.useSupabaseAdmin.mockImplementation(() => ({
    from: routeMocks.from,
    rpc: routeMocks.rpc,
  }));
});

afterAll(() => vi.unstubAllGlobals());

function request(path: string, method: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { authorization: "Bearer dbk_live_test" };
  if (body !== undefined) headers["content-type"] = "application/json";
  return handle(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

const syncBody = (overrides: Record<string, unknown> = {}) => ({
  credits: [
    {
      language: "fr-FR",
      voice_actor_id: 41,
      character_name: "Ratchet",
      actor_id: 19506,
      show_character_id: roleId,
      ...overrides,
    },
  ],
});

describe("credits sync with a show character", () => {
  it("creates the credit with its show character", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: [{ work_id: 50, created: true, after: null }],
      error: null,
    });

    const response = await request("/shows/615/credits/sync", "POST", syncBody());

    expect(response.status).toBe(200);
    expect((await response.json()).data[0]).toMatchObject({ action: "create" });
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_mutate_credits", {
      p_token_id: "token",
      p_user_id: "admin-user",
      p_operation: "sync",
      p_items: [
        expect.objectContaining({
          content_type: "tv",
          content_id: 615,
          actor_person_id: 19506,
          show_character_id: roleId,
          game_character_id: null,
        }),
      ],
    });
  });

  it("previews the link in a dry run", async () => {
    const response = await request("/shows/615/credits/sync?dry_run=true", "POST", syncBody());

    expect((await response.json()).data[0]).toMatchObject({
      action: "create",
      would_create: { show_character_id: roleId, game_character_id: null },
    });
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("links a credit that already exists in place, keeping its id", async () => {
    tables.work = [credit()];
    routeMocks.rpc.mockResolvedValue({
      data: [{ work_id: 9, created: false, after: null }],
      error: null,
    });

    const response = await request("/shows/615/credits/sync", "POST", syncBody());

    expect((await response.json()).data[0]).toMatchObject({
      action: "update",
      credit: "/api/v1/shows/615/credits/9",
      changes: { show_character_id: { from: null, to: roleId } },
    });
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_mutate_credits", {
      p_token_id: "token",
      p_user_id: "admin-user",
      p_operation: "sync",
      p_items: [{ work_id: 9, expected_updated_at: version, show_character_id: roleId }],
    });
  });

  it("leaves a linked credit alone, and an omitted link alone", async () => {
    tables.work = [credit({ show_character_id: roleId })];
    const same = await request("/shows/615/credits/sync?dry_run=true", "POST", syncBody());
    expect((await same.json()).data[0]).toMatchObject({ action: "unchanged" });

    const omitted = await request(
      "/shows/615/credits/sync?dry_run=true",
      "POST",
      syncBody({ show_character_id: null }),
    );
    expect((await omitted.json()).data[0]).toMatchObject({ action: "unchanged" });
  });

  it("identifies a credit by its show character: the same role is one credit, another role with the same name is another", async () => {
    const otherRoleId = "22222222-2222-4222-8222-222222222222";
    tables.work = [credit({ show_character_id: otherRoleId })];

    // A credit of the same name that belongs to another role is not this credit.
    const another = await request("/shows/615/credits/sync?dry_run=true", "POST", syncBody());
    expect((await another.json()).data[0]).toMatchObject({ action: "create" });

    // The same role is the same credit, whatever name it is sent under.
    tables.work = [credit({ show_character_id: roleId, character_name: "Ratchet (young)" })];
    const same = await request("/shows/615/credits/sync?dry_run=true", "POST", syncBody());
    expect((await same.json()).data[0]).toMatchObject({
      action: "unchanged",
      credit: "/api/v1/shows/615/credits/9",
    });
  });

  it("does not add a second credit when a retry leaves the show character out", async () => {
    tables.work = [credit({ show_character_id: roleId })];
    const retry = await request(
      "/shows/615/credits/sync?dry_run=true",
      "POST",
      syncBody({ show_character_id: null }),
    );
    expect((await retry.json()).data[0]).toMatchObject({ action: "unchanged" });

    tables.work = [
      credit({ id: 9, show_character_id: roleId }),
      credit({ id: 10, show_character_id: "22222222-2222-4222-8222-222222222222" }),
    ];
    const ambiguous = await request(
      "/shows/615/credits/sync?dry_run=true",
      "POST",
      syncBody({ show_character_id: null }),
    );
    expect(ambiguous.status).toBe(409);
    expect((await ambiguous.json()).error.message).toContain("show_character_id");
  });

  it("refuses a show character of another show before any write", async () => {
    tables.show_characters = null;

    const response = await request("/shows/615/credits/sync", "POST", syncBody());

    expect(response.status).toBe(422);
    expect((await response.json()).error.message).toContain("credits.0");
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("refuses a show character on other media", async () => {
    const response = await request("/movies/234004/credits/sync", "POST", syncBody());

    expect(response.status).toBe(400);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });
});

describe("PATCH /shows/{id}/credits/{workId}", () => {
  const written = (showCharacterId: string | null) => ({
    performance: "dialogues",
    updated_at: "2026-11-30T10:05:00+00:00",
    note: null,
    reviewed_status: "accepted",
    character_name: "Ratchet",
    actor_id: 19506,
    game_character_id: null,
    movie_character_id: null,
    show_character_id: showCharacterId,
    // The credit's position in the game cast order; always null for films and shows.
    cast_rank: null,
  });

  beforeEach(() => {
    tables.work = {
      ...credit(),
      note: null,
      reviewed_status: "accepted",
      voice_actors: { id: 41, firstname: "James", lastname: "Arnold Taylor" },
      dubbing_projects: { language: "fr-FR", media: show },
    };
  });

  it("links the credit to a show character and returns the link", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: [{ work_id: 9, created: false, after: written(roleId) }],
      error: null,
    });

    const response = await request("/shows/615/credits/9", "PATCH", {
      show_character_id: roleId,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 9, show_character_id: roleId });
    expect(routeMocks.rpc).toHaveBeenCalledWith("api_mutate_credits", {
      p_token_id: "token",
      p_user_id: "admin-user",
      p_operation: "update",
      p_items: [{ work_id: 9, expected_updated_at: version, show_character_id: roleId }],
    });
  });

  it("removes the link with null", async () => {
    routeMocks.rpc.mockResolvedValue({
      data: [{ work_id: 9, created: false, after: written(null) }],
      error: null,
    });

    const response = await request("/shows/615/credits/9", "PATCH", {
      show_character_id: null,
    });

    expect((await response.json()).show_character_id).toBeNull();
    expect(routeMocks.rpc).toHaveBeenCalledWith(
      "api_mutate_credits",
      expect.objectContaining({
        p_items: [expect.objectContaining({ show_character_id: null })],
      }),
    );
  });

  it("refuses both a game and a show character", async () => {
    const response = await request("/shows/615/credits/9", "PATCH", {
      game_character_id: roleId,
      show_character_id: roleId,
    });

    expect(response.status).toBe(400);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["23503", 422],
    ["22023", 422],
    ["55000", 409],
  ])("maps database error %s to HTTP %i", async (code, status) => {
    routeMocks.rpc.mockResolvedValue({ data: null, error: { code, hint: "0" } });

    const response = await request("/shows/615/credits/9", "PATCH", {
      show_character_id: roleId,
    });

    expect(response.status).toBe(status);
  });
});
