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

const gameMedia = { id: 601, kind: "video_game", content_id: 1942 };
const roleId = "11111111-1111-4111-8111-111111111111";
const globalCharacterId = "22222222-2222-4222-8222-222222222222";
const tables: Record<string, unknown> = {};

let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  const [syncRoute, charactersRoute] = await Promise.all([
    import("../../api/v1/[type]/[id]/credits/sync.post"),
    import("../../api/v1/[type]/[id]/characters.get"),
  ]);
  const router = createRouter();
  router.post("/:type/:id/credits/sync", syncRoute.default);
  router.get("/:type/:id/characters", charactersRoute.default);
  const app = createApp();
  app.use(router);
  handle = toWebHandler(app);
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(tables)) delete tables[key];
  Object.assign(tables, {
    media: gameMedia,
    game_characters: [
      {
        id: roleId,
        name: "Ciri",
        igdb_character_id: null,
        wikidata_qid: null,
        character_id: globalCharacterId,
        media: gameMedia,
      },
    ],
    voice_actors: { id: 41, firstname: "Voice", lastname: "Actor" },
    dubbing_projects: [{ id: 71, language: "fr-FR", media: gameMedia }],
    work: [],
  });
  routeMocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "admin-user",
    scopes: [
      "credits:read",
      "credits:create",
      "credits:update",
      "characters:read",
    ] satisfies ApiScope[],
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
  if (method !== "GET") headers["idempotency-key"] = "11111111-1111-4111-8111-111111111111";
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
      character_name: "Ciri",
      game_character_id: roleId,
      ...overrides,
    },
  ],
});

describe("credits sync with a game character", () => {
  it("refuses to add a linked credit next to an unlinked one with the same role name", async () => {
    tables.work = [
      {
        id: 9,
        character_name: "  CIRI ",
        actor_id: null,
        game_character_id: null,
        highlight: false,
        performance: "dialogues",
        updated_at: "2026-11-30T10:00:00Z",
      },
    ];

    const response = await request("/games/1942/credits/sync?dry_run=true", "POST", syncBody());

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("unlinked_credit_exists");
    expect(body.error.message).toContain("credits.0");
    expect(body.error.message).toContain("/credits/9");
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("also names an unlinked credit that carries a cast id", async () => {
    tables.work = [
      {
        id: 12,
        character_name: "Ciri",
        actor_id: 77,
        game_character_id: null,
        highlight: false,
        performance: "dialogues",
        updated_at: "2026-11-30T10:00:00Z",
      },
    ];

    const response = await request("/games/1942/credits/sync?dry_run=true", "POST", syncBody());

    expect(response.status).toBe(409);
    expect((await response.json()).error.message).toContain("/credits/12");
  });

  it("matches the credit that is already linked to the same character", async () => {
    tables.work = [
      {
        id: 10,
        character_name: "Ciri",
        actor_id: null,
        game_character_id: roleId,
        highlight: false,
        performance: "dialogues",
        updated_at: "2026-11-30T10:00:00Z",
      },
      {
        id: 9,
        character_name: "Ciri",
        actor_id: null,
        game_character_id: null,
        highlight: false,
        performance: "dialogues",
        updated_at: "2026-11-30T10:00:00Z",
      },
    ];

    const response = await request("/games/1942/credits/sync?dry_run=true", "POST", syncBody());

    expect(response.status).toBe(200);
    expect((await response.json()).data[0]).toMatchObject({ action: "unchanged" });
  });

  it("creates the credit when no credit has that role name", async () => {
    tables.work = [
      {
        id: 9,
        character_name: "Another role",
        actor_id: null,
        game_character_id: null,
        highlight: false,
        performance: "dialogues",
        updated_at: "2026-11-30T10:00:00Z",
      },
    ];

    const response = await request("/games/1942/credits/sync?dry_run=true", "POST", syncBody());

    expect(response.status).toBe(200);
    expect((await response.json()).data[0]).toMatchObject({ action: "create" });
  });
});

describe("GET /games/{id}/characters", () => {
  it("returns the DubbingBase character a role belongs to, and null for text-only credits", async () => {
    tables.work = [
      {
        dubbing_project_id: 71,
        character_name: "Ciri",
        game_character_id: roleId,
        movie_character_id: null,
        show_character_id: null,
      },
      {
        dubbing_project_id: 71,
        character_name: "Guard",
        game_character_id: null,
        movie_character_id: null,
        show_character_id: null,
      },
    ];

    const response = await request("/games/1942/characters", "GET");

    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data).toEqual([
      expect.objectContaining({
        name: "Ciri",
        game_character_id: roleId,
        character_id: globalCharacterId,
      }),
      expect.objectContaining({ name: "Guard", game_character_id: null, character_id: null }),
    ]);
  });

  it("lists a registered role with no credits and its link", async () => {
    const response = await request("/games/1942/characters", "GET");

    expect((await response.json()).data).toEqual([
      expect.objectContaining({ name: "Ciri", credits: 0, character_id: globalCharacterId }),
    ]);
  });
});
