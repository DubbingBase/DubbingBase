import { createApp, createError, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  useSupabaseAdmin: vi.fn(),
  fetchTmdb: vi.fn(),
  fetchTmdbCredits: vi.fn(),
  getIgdbGame: vi.fn(),
  getIgdbGameCharacters: vi.fn(),
}));

vi.mock("../auth", () => ({ requireUser: routeMocks.requireUser }));
vi.mock("../db/client", () => ({
  useSupabaseAdmin: routeMocks.useSupabaseAdmin,
}));
vi.mock("../../utils", () => ({
  useTmdbClient: () => ({
    fetchMediaDetails: routeMocks.fetchTmdb,
    fetchMediaCredits: routeMocks.fetchTmdbCredits,
  }),
  useIgdbClient: () => ({
    getGame: routeMocks.getIgdbGame,
    getGameCharacters: routeMocks.getIgdbGameCharacters,
  }),
  useOpenLibraryClient: () => ({ getBook: vi.fn() }),
  usePodcastClient: () => ({ getPodcast: vi.fn() }),
}));

let handler: typeof import("../../api/save-dubbing-project.post").default;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  handler = (await import("../../api/save-dubbing-project.post")).default;
});

beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.requireUser.mockReturnValue({
    id: "admin-1",
    app_metadata: { role: "admin" },
  });
  routeMocks.fetchTmdb.mockResolvedValue({
    id: 90,
    credits: { cast: [{ id: 12 }] },
  });
  routeMocks.fetchTmdbCredits.mockResolvedValue({ cast: [{ id: 12 }] });
  routeMocks.getIgdbGame.mockResolvedValue({ id: 42 });
  routeMocks.getIgdbGameCharacters.mockResolvedValue([{ id: 7 }]);
});
afterAll(() => vi.unstubAllGlobals());

function createSupabaseMock(result: {
  data: Array<{
    project_id: number;
    updated_at: string | null;
    audit_log_id: string;
    replayed: boolean;
  }> | null;
  error: { code: string; message?: string } | null;
}) {
  const rpc = vi.fn(async () => result);
  const localCharacterQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn(
      async (): Promise<{
        data: Array<{ id: string; igdb_character_id: number | null }>;
        error: null;
      }> => ({
        data: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            igdb_character_id: null,
          },
        ],
        error: null,
      }),
    ),
  };
  routeMocks.useSupabaseAdmin.mockReturnValue({
    rpc,
    from: vi.fn(() => localCharacterQuery),
  });
  return { rpc, localCharacterQuery };
}

async function post(body: unknown): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => handler(event)),
  );
  return toWebHandler(app)(
    new Request("http://localhost/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function validBody() {
  return {
    request_id: "e65a9ae4-d053-4c2f-a85c-9273b95e1288",
    project_id: 51,
    expected_updated_at: "2026-10-15T12:00:00",
    project: {
      content_id: 90,
      content_type: "movie",
      language: "fr-FR",
      studio_id: null,
      status: "validated",
    },
    crew: [{ job_id: 1, person_id: 8 }],
    cast: [
      {
        id: 27,
        expected_updated_at: "2026-10-15T12:00:00.000Z",
        expected: {
          actor_id: 12,
          character_name: "Rôle",
          voice_actor_id: 8,
          performance: "dialogues",
          note: null,
          status: "validated",
        },
        actor_id: 12,
        character_name: "Rôle",
        voice_actor_id: 8,
        performance: "dialogues",
        note: null,
      },
    ],
  };
}

const draftCharacterId = "22222222-2222-4222-8222-222222222222";

function gameDraftBody() {
  const body = validBody();
  return {
    ...body,
    project: { ...body.project, content_id: 42, content_type: "video_game" },
    cast: [{ game_character_id: draftCharacterId, character_name: "Draft Role" }],
    new_game_characters: { [draftCharacterId]: "Draft Role" },
  };
}

describe("POST /api/save-dubbing-project", () => {
  it.each([
    ["Removing a crew assignment requires an administrator", "crew_removal"],
    ["Private database error details", "other"],
  ])("logs a fixed reason for a denied trusted save (%s)", async (message, reason) => {
    routeMocks.requireUser.mockReturnValue({ id: "editor", app_metadata: { trusted: true } });
    createSupabaseMock({ data: null, error: { code: "42501", message } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const response = await post({ ...validBody(), project_id: 51 });
      expect(response.status).toBe(403);
      expect(warn).toHaveBeenCalledWith("Controlled project save denied", {
        reason,
        editor: "trusted",
      });
      expect(JSON.stringify(warn.mock.calls)).not.toContain(message);
    } finally {
      warn.mockRestore();
    }
  });

  it.each([
    { app_metadata: {}, user_metadata: { trusted: true } },
    { app_metadata: { trusted: true, blocked: true } },
    { app_metadata: { trusted: "true" } },
  ])("rejects a non-editor before external lookups or privileged writes", async (user) => {
    routeMocks.requireUser.mockReturnValue({ id: "ordinary", ...user });
    const { rpc } = createSupabaseMock({ data: null, error: null });
    expect((await post(validBody())).status).toBe(403);
    expect(routeMocks.fetchTmdb).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects protected project fields before any RPC", async () => {
    const { rpc } = createSupabaseMock({ data: null, error: null });
    const body = {
      ...validBody(),
      project: { ...validBody().project, updated_at: "client-value" },
    };

    const response = await post(body);

    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes explicit saved-role removals to the atomic game project save", async () => {
    routeMocks.getIgdbGame.mockRejectedValue(new Error("IGDB unavailable"));
    const body = validBody();
    const { id, expected_updated_at, expected } = body.cast[0]!;
    const removal = { id, expected_updated_at, expected, remove: true };
    const { rpc } = createSupabaseMock({
      data: [{ project_id: 51, updated_at: null, audit_log_id: "audit", replayed: false }],
      error: null,
    });

    const response = await post({
      ...body,
      project: { ...body.project, content_id: 42, content_type: "video_game" },
      cast: [removal],
    });

    expect(response.status).toBe(200);
    expect(routeMocks.getIgdbGame).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      "save_dubbing_project_editor",
      expect.objectContaining({ p_project_id: 51, p_cast: [removal] }),
    );
  });

  it("validates media and actor references, then sends the entire save to one atomic RPC", async () => {
    const result = {
      project_id: 51,
      updated_at: "2026-10-15T12:05:00",
      audit_log_id: "f20d747e-c98e-43ea-9356-133fcbf0b496",
      replayed: false,
    };
    const { rpc } = createSupabaseMock({ data: [result], error: null });
    const body = validBody();

    const response = await post(body);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      projectId: 51,
      updatedAt: result.updated_at,
      auditLogId: result.audit_log_id,
      replayed: false,
    });
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("save_dubbing_project_editor", {
      p_actor_id: "admin-1",
      p_request_id: body.request_id,
      p_project_id: body.project_id,
      p_expected_updated_at: body.expected_updated_at,
      p_project: body.project,
      p_crew: body.crew,
      p_cast: body.cast,
    });
  });

  it("validates TV actors against aggregate credits", async () => {
    routeMocks.fetchTmdb.mockResolvedValue({ id: 90, credits: { cast: [] } });
    const { rpc } = createSupabaseMock({
      data: [
        {
          project_id: 51,
          updated_at: "2026-10-15T12:05:00",
          audit_log_id: "f20d747e-c98e-43ea-9356-133fcbf0b496",
          replayed: false,
        },
      ],
      error: null,
    });
    const body = validBody();
    body.project.content_type = "tv";

    const response = await post(body);

    expect(response.status, await response.clone().text()).toBe(200);
    expect(routeMocks.fetchTmdbCredits).toHaveBeenCalledWith("tv", 90);
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("saves a local game identity when IGDB is unavailable", async () => {
    const { rpc, localCharacterQuery } = createSupabaseMock({
      data: [
        {
          project_id: 51,
          updated_at: "2026-10-15T12:05:00",
          audit_log_id: "f20d747e-c98e-43ea-9356-133fcbf0b496",
          replayed: false,
        },
      ],
      error: null,
    });
    routeMocks.getIgdbGame.mockRejectedValue(new Error("IGDB unavailable"));
    const localId = "11111111-1111-4111-8111-111111111111";
    const currentBody = validBody();
    const body = {
      ...currentBody,
      project: {
        ...currentBody.project,
        content_type: "video_game",
        content_id: 42,
      },
      cast: [
        {
          character_name: "Local-only role",
          game_character_id: localId,
          voice_actor_id: 8,
          performance: "dialogues",
          note: null,
        },
      ],
    };

    const response = await post(body);

    expect(response.status).toBe(200);
    expect(localCharacterQuery.in).toHaveBeenCalledWith("id", [localId]);
    expect(routeMocks.getIgdbGame).not.toHaveBeenCalled();
    expect(routeMocks.getIgdbGameCharacters).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      "save_dubbing_project_editor",
      expect.objectContaining({
        p_cast: [
          expect.objectContaining({
            game_character_id: localId,
            character_name: "Local-only role",
          }),
        ],
      }),
    );
  });

  it("uses one atomic save for draft characters and verifies only persisted character IDs", async () => {
    const { rpc, localCharacterQuery } = createSupabaseMock({
      data: [{ project_id: 51, updated_at: null, audit_log_id: "audit-1", replayed: false }],
      error: null,
    });
    const body = gameDraftBody();
    const localId = "11111111-1111-4111-8111-111111111111";
    body.cast.push({ game_character_id: localId, character_name: "Existing Role" });

    expect((await post(body)).status).toBe(200);
    expect(localCharacterQuery.in).toHaveBeenCalledExactlyOnceWith("id", [localId]);
    expect(routeMocks.getIgdbGame).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("save_dubbing_project_editor_with_characters", {
      p_actor_id: "admin-1",
      p_request_id: body.request_id,
      p_project_id: body.project_id,
      p_expected_updated_at: body.expected_updated_at,
      p_project: body.project,
      p_crew: body.crew,
      p_cast: body.cast,
      p_new_game_characters: body.new_game_characters,
    });
  });

  it("rejects unused drafts and drafts with an IGDB mapping before saving", async () => {
    const { rpc } = createSupabaseMock({ data: null, error: null });
    const body = gameDraftBody();

    expect((await post({ ...body, cast: [] })).status).toBe(400);
    expect((await post({ ...body, cast: [{ ...body.cast[0], character_id: 7 }] })).status).toBe(
      400,
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it("verifies a new game's ID even when the cast contains a draft character", async () => {
    const { rpc } = createSupabaseMock({ data: null, error: null });
    routeMocks.getIgdbGame.mockResolvedValue(null);
    const response = await post({
      ...gameDraftBody(),
      project_id: null,
      expected_updated_at: null,
    });

    expect(response.status).toBe(422);
    expect(routeMocks.getIgdbGame).toHaveBeenCalledExactlyOnceWith(42);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects the retired provider character id on a game cast row", async () => {
    const { rpc } = createSupabaseMock({ data: null, error: null });
    const currentBody = validBody();
    const body = {
      ...currentBody,
      project: { ...currentBody.project, content_type: "video_game", content_id: 42 },
      cast: [{ character_id: 7, character_name: "Role", voice_actor_id: 8 }],
    };

    expect((await post(body)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  describe("movie characters", () => {
    const movieDraftId = "33333333-3333-4333-8333-333333333333";
    const roleId = "44444444-4444-4444-8444-444444444444";
    const saved = {
      data: [{ project_id: 51, updated_at: null, audit_log_id: "audit-1", replayed: false }],
      error: null,
    };

    function movieDraftBody() {
      const body = validBody();
      return {
        ...body,
        project_id: null,
        expected_updated_at: null,
        cast: [
          {
            movie_character_id: movieDraftId,
            actor_id: 12,
            character_name: "Ratchet",
            voice_actor_id: 8,
          },
        ],
        new_movie_characters: { [movieDraftId]: { name: "Ratchet", tmdb_cast_id: 40 } },
      };
    }

    beforeEach(() => {
      routeMocks.fetchTmdb.mockResolvedValue({
        id: 90,
        credits: { cast: [{ id: 12, cast_id: 40, character: "Ratchet (voice)" }] },
      });
    });

    it("registers new roles with the save in one atomic RPC", async () => {
      const { rpc } = createSupabaseMock(saved);
      const body = movieDraftBody();

      expect((await post(body)).status).toBe(200);
      expect(rpc).toHaveBeenCalledExactlyOnceWith(
        "save_dubbing_project_editor_with_movie_characters",
        {
          p_actor_id: "admin-1",
          p_request_id: body.request_id,
          p_project_id: null,
          p_expected_updated_at: null,
          p_project: body.project,
          p_crew: body.crew,
          p_cast: body.cast,
          p_new_movie_characters: body.new_movie_characters,
        },
      );
    });

    it("passes an existing role (and the one the credit is expected to have) through the plain save", async () => {
      const { rpc } = createSupabaseMock(saved);
      const body = validBody();
      const [row] = body.cast;
      const cast = [
        {
          ...row,
          movie_character_id: roleId,
          expected: { ...row?.expected, movie_character_id: null },
        },
      ];

      expect((await post({ ...body, cast })).status).toBe(200);
      expect(rpc).toHaveBeenCalledExactlyOnceWith(
        "save_dubbing_project_editor",
        expect.objectContaining({ p_cast: cast }),
      );
    });

    it("rejects roles the cast does not use, a draft that is not a movie's, and roles on other media", async () => {
      const { rpc } = createSupabaseMock({ data: null, error: null });
      const body = movieDraftBody();

      expect((await post({ ...body, cast: [] })).status).toBe(400);
      expect(
        (await post({ ...body, new_movie_characters: { [movieDraftId]: { name: " Ratchet" } } }))
          .status,
      ).toBe(400);
      expect(
        (
          await post({
            ...body,
            project: { ...body.project, content_type: "tv" },
          })
        ).status,
      ).toBe(400);
      const game = gameDraftBody();
      expect(
        (await post({ ...game, cast: [{ ...game.cast[0], movie_character_id: movieDraftId }] }))
          .status,
      ).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
    });

    it("refuses a new role whose TMDB cast entry is missing or belongs to another actor", async () => {
      const { rpc } = createSupabaseMock({ data: null, error: null });
      const body = movieDraftBody();

      const unknownEntry = {
        ...body,
        new_movie_characters: { [movieDraftId]: { name: "Ratchet", tmdb_cast_id: 99 } },
      };
      expect((await post(unknownEntry)).status).toBe(422);

      routeMocks.fetchTmdb.mockResolvedValue({
        id: 90,
        credits: {
          cast: [
            { id: 12, cast_id: 40 },
            { id: 13, cast_id: 41 },
          ],
        },
      });
      const otherActor = {
        ...body,
        cast: [{ ...body.cast[0], actor_id: 13 }],
      };
      expect((await post(otherActor)).status).toBe(422);
      expect(rpc).not.toHaveBeenCalled();
    });

    it("passes the TVDB character of a new role, and refuses a malformed one", async () => {
      const { rpc } = createSupabaseMock(saved);
      const body = movieDraftBody();
      const role = body.new_movie_characters[movieDraftId];

      const withTvdb = {
        ...body,
        new_movie_characters: { [movieDraftId]: { ...role, tvdb_character_id: 7777 } },
      };
      expect((await post(withTvdb)).status).toBe(200);
      expect(rpc.mock.calls[0]?.[1]).toMatchObject({
        p_new_movie_characters: {
          [movieDraftId]: expect.objectContaining({ tvdb_character_id: 7777 }),
        },
      });

      const malformed = {
        ...body,
        new_movie_characters: { [movieDraftId]: { ...role, tvdb_character_id: "7777" } },
      };
      expect((await post(malformed)).status).toBe(400);
    });

    it("accepts a new role for a character TMDB does not list", async () => {
      const { rpc } = createSupabaseMock(saved);
      const body = movieDraftBody();
      const custom = {
        ...body,
        cast: [{ movie_character_id: movieDraftId, character_name: "Narrator", voice_actor_id: 8 }],
        new_movie_characters: { [movieDraftId]: { name: "Narrator", tmdb_cast_id: null } },
      };

      expect((await post(custom)).status).toBe(200);
      expect(rpc).toHaveBeenCalledOnce();
    });
  });

  describe("show characters", () => {
    const showDraftId = "33333333-3333-4333-8333-333333333333";
    const roleId = "44444444-4444-4444-8444-444444444444";
    const creditId = "5256c8c219c2956ff604858a";
    const saved = {
      data: [{ project_id: 51, updated_at: null, audit_log_id: "audit-1", replayed: false }],
      error: null,
    };

    function showBody() {
      const body = validBody();
      return { ...body, project: { ...body.project, content_type: "tv" } };
    }

    function showDraftBody() {
      const body = showBody();
      return {
        ...body,
        project_id: null,
        expected_updated_at: null,
        cast: [
          {
            show_character_id: showDraftId,
            actor_id: 12,
            character_name: "Fry",
            voice_actor_id: 8,
          },
        ],
        new_show_characters: { [showDraftId]: { name: "Fry", tmdb_credit_id: creditId } },
      };
    }

    beforeEach(() => {
      routeMocks.fetchTmdb.mockResolvedValue({ id: 90 });
      // A show's cast is its aggregate credits: one entry per person, one credit per character.
      routeMocks.fetchTmdbCredits.mockResolvedValue({
        cast: [
          { id: 12, roles: [{ credit_id: creditId, character: "Fry" }] },
          { id: 13, roles: [{ credit_id: "5256c8c219c2956ff604858b", character: "Leela" }] },
        ],
      });
    });

    it("attributes a trusted correction to the same credit, even without a character record", async () => {
      routeMocks.requireUser.mockReturnValue({ id: "editor", app_metadata: { trusted: true } });
      const { rpc } = createSupabaseMock(saved);
      const draft = showDraftBody();
      expect((await post(draft)).status).toBe(403);
      expect(rpc).not.toHaveBeenCalled();
      const existing = validBody().cast[0]!;
      const body = {
        ...draft,
        project_id: 51,
        expected_updated_at: validBody().expected_updated_at,
        cast: [
          {
            ...existing,
            ...draft.cast[0],
            expected: { ...existing.expected, show_character_id: null },
          },
        ],
      };
      expect((await post(body)).status).toBe(200);
      expect(rpc).toHaveBeenCalledExactlyOnceWith(
        "save_dubbing_project_editor",
        expect.objectContaining({
          p_actor_id: "editor",
          p_cast: [expect.objectContaining({ id: existing.id, character_name: "Fry" })],
        }),
      );
      expect(rpc.mock.calls[0]).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ p_new_show_characters: expect.anything() }),
        ]),
      );
    });

    it("registers new roles with the save in one atomic RPC", async () => {
      const { rpc } = createSupabaseMock(saved);
      const body = showDraftBody();

      expect((await post(body)).status).toBe(200);
      expect(rpc).toHaveBeenCalledExactlyOnceWith(
        "save_dubbing_project_editor_with_show_characters",
        {
          p_actor_id: "admin-1",
          p_request_id: body.request_id,
          p_project_id: null,
          p_expected_updated_at: null,
          p_project: body.project,
          p_crew: body.crew,
          p_cast: body.cast,
          p_new_show_characters: body.new_show_characters,
        },
      );
    });

    it("passes an existing role (and the one the credit is expected to have) through the plain save", async () => {
      const { rpc } = createSupabaseMock(saved);
      const body = showBody();
      const [row] = body.cast;
      const cast = [
        {
          ...row,
          show_character_id: roleId,
          expected: { ...row?.expected, show_character_id: null },
        },
      ];

      expect((await post({ ...body, cast })).status).toBe(200);
      expect(rpc).toHaveBeenCalledExactlyOnceWith(
        "save_dubbing_project_editor",
        expect.objectContaining({ p_cast: cast }),
      );
    });

    it("rejects roles the cast does not use, malformed drafts, and roles on other media", async () => {
      const { rpc } = createSupabaseMock({ data: null, error: null });
      const body = showDraftBody();

      expect((await post({ ...body, cast: [] })).status).toBe(400);
      expect(
        (
          await post({
            ...body,
            new_show_characters: { [showDraftId]: { name: " Fry", tmdb_credit_id: creditId } },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await post({
            ...body,
            new_show_characters: { [showDraftId]: { name: "Fry", tmdb_credit_id: "42" } },
          })
        ).status,
      ).toBe(400);
      // Show drafts only exist for shows; a film's cast cannot carry a show role.
      expect(
        (await post({ ...body, project: { ...body.project, content_type: "movie" } })).status,
      ).toBe(400);
      const game = gameDraftBody();
      expect(
        (await post({ ...game, cast: [{ ...game.cast[0], show_character_id: showDraftId }] }))
          .status,
      ).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
    });

    it("refuses a new role whose TMDB credit is missing or belongs to another actor", async () => {
      const { rpc } = createSupabaseMock({ data: null, error: null });
      const body = showDraftBody();

      const unknownCredit = {
        ...body,
        new_show_characters: {
          [showDraftId]: { name: "Fry", tmdb_credit_id: "ffffffffffffffffffffffff" },
        },
      };
      expect((await post(unknownCredit)).status).toBe(422);

      const otherActor = { ...body, cast: [{ ...body.cast[0], actor_id: 13 }] };
      expect((await post(otherActor)).status).toBe(422);
      expect(rpc).not.toHaveBeenCalled();
    });

    it("passes the TVDB character of a new role, and refuses a malformed one", async () => {
      const { rpc } = createSupabaseMock(saved);
      const body = showDraftBody();
      const role = body.new_show_characters[showDraftId];

      const withTvdb = {
        ...body,
        new_show_characters: { [showDraftId]: { ...role, tvdb_character_id: 7777 } },
      };
      expect((await post(withTvdb)).status).toBe(200);
      expect(rpc.mock.calls[0]?.[1]).toMatchObject({
        p_new_show_characters: {
          [showDraftId]: expect.objectContaining({ tvdb_character_id: 7777 }),
        },
      });

      const malformed = {
        ...body,
        new_show_characters: { [showDraftId]: { ...role, tvdb_character_id: 0 } },
      };
      expect((await post(malformed)).status).toBe(400);
    });

    it("accepts a new role for a character TMDB does not list", async () => {
      const { rpc } = createSupabaseMock(saved);
      const body = showDraftBody();
      const custom = {
        ...body,
        cast: [{ show_character_id: showDraftId, character_name: "Narrator", voice_actor_id: 8 }],
        new_show_characters: { [showDraftId]: { name: "Narrator", tmdb_credit_id: null } },
      };

      expect((await post(custom)).status).toBe(200);
      expect(rpc).toHaveBeenCalledOnce();
    });
  });

  it("returns a conflict instead of success for a stale RPC result", async () => {
    const { rpc } = createSupabaseMock({
      data: null,
      error: { code: "55000" },
    });

    const response = await post(validBody());

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      statusMessage: "Project data changed; reload before saving again",
    });
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("returns a retryable conflict when PostgreSQL aborts a deadlocked save", async () => {
    createSupabaseMock({ data: null, error: { code: "40P01" } });

    const response = await post(validBody());

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      statusMessage: "Project data changed; reload before saving again",
    });
  });

  it("rejects an actor that is not in the media provider cast", async () => {
    const { rpc } = createSupabaseMock({ data: null, error: null });
    const body = validBody();
    const castRow = body.cast.at(0);
    if (!castRow) throw new Error("Expected one cast row in valid body");
    castRow.actor_id = 999;

    const response = await post(body);

    expect(response.status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["40001", "PT409"])(
    "returns a conflict for a stale project version (%s)",
    async (code) => {
      createSupabaseMock({ data: null, error: { code } });

      const response = await post(validBody());

      expect(response.status).toBe(409);
    },
  );
});
