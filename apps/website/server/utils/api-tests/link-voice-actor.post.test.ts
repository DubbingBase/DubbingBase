import { createApp, createError, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  useSupabaseAdmin: vi.fn(),
  fetchMediaDetails: vi.fn(),
  notifyContributionEdit: vi.fn(),
  getGame: vi.fn(),
  getGameCharacters: vi.fn(),
  getBook: vi.fn(),
  getPodcast: vi.fn(),
}));

vi.mock("../auth", () => ({ requireUser: routeMocks.requireUser }));
vi.mock("../notifications/contribution", () => ({
  notifyContributionEdit: routeMocks.notifyContributionEdit,
}));
vi.mock("../db/client", () => ({
  useSupabaseAdmin: routeMocks.useSupabaseAdmin,
}));
vi.mock("../../utils", () => ({
  useTmdbClient: () => ({ fetchMediaDetails: routeMocks.fetchMediaDetails }),
  useIgdbClient: () => ({
    getGame: routeMocks.getGame,
    getGameCharacters: routeMocks.getGameCharacters,
  }),
  useOpenLibraryClient: () => ({ getBook: routeMocks.getBook }),
  usePodcastClient: () => ({ getPodcast: routeMocks.getPodcast }),
}));

let handler: typeof import("../../api/link-voice-actor.post").default;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  handler = (await import("../../api/link-voice-actor.post")).default;
});

beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.requireUser.mockReturnValue({
    id: "actor-user-1",
    app_metadata: { role: "user" },
  });
  routeMocks.fetchMediaDetails.mockResolvedValue({
    id: 90,
    credits: { cast: [{ id: 12 }] },
  });
});

afterAll(() => vi.unstubAllGlobals());

const requestId = "e65a9ae4-d053-4c2f-a85c-9273b95e1288";

function validBody() {
  return {
    request_id: requestId,
    voice_actor_id: 41,
    media_type: "movie",
    media_id: 90,
    actor_id: 12,
    character_name: " Rôle libre ",
    performance: "dialogues",
    dubbing_language: "fr-FR",
  };
}

function query(result: { data: unknown; error: { code: string } | null }, list: unknown[] = []) {
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    in: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => result),
    single: vi.fn(async () => result),
    // Awaiting the chain itself returns a list, as for the same-name credit check.
    then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
      resolve({ data: list, error: null }),
  };
  return chain;
}

function createSupabaseMock(options?: {
  ownership?: boolean;
  existingCredits?: Array<{
    id: number;
    actor_id: number | null;
    character_name: string | null;
    game_character_id: string | null;
    movie_character_id?: string | null;
    show_character_id?: string | null;
  }>;
  rpcResult?: {
    data: Array<{
      work_id: number;
      project_id: number;
      audit_log_id: string;
      replayed: boolean;
    }> | null;
    error: { code: string } | null;
  };
}) {
  const rpc = vi.fn(
    async () =>
      options?.rpcResult ?? {
        data: [
          {
            work_id: 73,
            project_id: 25,
            audit_log_id: "audit-work-1",
            replayed: false,
          },
        ],
        error: null,
      },
  );
  const from = vi.fn((table: string) => {
    if (table === "user_voice_actor_links") {
      return query({
        data: options?.ownership === false ? null : { id: "ownership-link" },
        error: null,
      });
    }
    if (table === "voice_actors") {
      return query({
        data: { id: 41, firstname: "Voice", lastname: "Actor" },
        error: null,
      });
    }
    if (table === "work") {
      return query(
        {
          data: {
            id: 73,
            dubbing_project_id: 25,
            voice_actor_id: 41,
            actor_id: 12,
            display_character_name: " Rôle libre ",
            performance: "dialogues",
            status: "user",
          },
          error: null,
        },
        options?.existingCredits ?? [],
      );
    }
    return query({ data: { id: 25 }, error: null }, [{ id: 25 }]);
  });
  routeMocks.useSupabaseAdmin.mockReturnValue({ from, rpc });
  return { from, rpc };
}

async function post(body: unknown, authenticated = true): Promise<Response> {
  if (!authenticated) {
    routeMocks.requireUser.mockImplementation(() => {
      throw createError({ statusCode: 401, message: "Unauthorized" });
    });
  }
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => {
      event.context.user = authenticated ? { id: "actor-user-1" } : undefined;
      return handler(event);
    }),
  );
  return toWebHandler(app)(
    new Request("http://localhost/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("POST /api/link-voice-actor", () => {
  it("rejects anonymous writes before accessing the service client", async () => {
    const { rpc } = createSupabaseMock();

    const response = await post(validBody(), false);

    expect(response.status).toBe(401);
    expect(routeMocks.useSupabaseAdmin).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("uses the authenticated actor and one transactional audited RPC", async () => {
    const { rpc } = createSupabaseMock();
    const body = validBody();

    const response = await post(body);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id: 73,
      dubbing_project_id: 25,
      voice_actor_id: 41,
      character_name: " Rôle libre ",
      voiceActorDetails: { id: 41 },
      auditLogId: "audit-work-1",
      replayed: false,
    });
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("create_voice_actor_work_link", {
      p_user_id: "actor-user-1",
      p_request_id: body.request_id,
      p_voice_actor_id: body.voice_actor_id,
      p_content_id: body.media_id,
      p_content_type: body.media_type,
      p_language: body.dubbing_language,
      p_actor_person_id: body.actor_id,
      p_game_character_id: null,
      p_character_name: body.character_name,
      p_performance: body.performance,
    });
  });

  it("links a local game character by UUID without requiring an IGDB character record", async () => {
    const { rpc } = createSupabaseMock();
    const body = {
      ...validBody(),
      media_type: "video_game",
      media_id: 70,
      actor_id: 0,
      game_character_id: "11111111-1111-4111-8111-111111111111",
    };

    const response = await post(body);

    expect(response.status).toBe(200);
    expect(routeMocks.getGame).not.toHaveBeenCalled();
    expect(routeMocks.getGameCharacters).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      "create_voice_actor_work_link",
      expect.objectContaining({
        p_actor_person_id: null,
        p_game_character_id: body.game_character_id,
      }),
    );
  });

  describe("linking a game credit to a local character", () => {
    const gameCharacterId = "11111111-1111-4111-8111-111111111111";
    const gameBody = () => ({
      ...validBody(),
      media_type: "video_game",
      media_id: 70,
      actor_id: 0,
      game_character_id: gameCharacterId,
    });

    it("stops with the unlinked credit that has the same performer and role name", async () => {
      const { rpc } = createSupabaseMock({
        existingCredits: [
          { id: 9, actor_id: null, character_name: "  RÔLE libre", game_character_id: null },
        ],
      });

      const response = await post(gameBody());

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        data: { code: "unlinked_credit_exists", work_id: 9 },
      });
      expect(rpc).not.toHaveBeenCalled();
    });

    it("also stops at an unlinked credit that carries a provider actor id", async () => {
      const { rpc } = createSupabaseMock({
        existingCredits: [
          { id: 9, actor_id: 12, character_name: "Rôle libre", game_character_id: null },
        ],
      });

      const response = await post(gameBody());

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ data: { work_id: 9 } });
      expect(rpc).not.toHaveBeenCalled();
    });

    it("ignores unlinked credits with another role name", async () => {
      const { rpc } = createSupabaseMock({
        existingCredits: [
          { id: 9, actor_id: null, character_name: "Autre rôle", game_character_id: null },
        ],
      });

      expect((await post(gameBody())).status).toBe(200);
      expect(rpc).toHaveBeenCalled();
    });

    it("lets an already linked credit through", async () => {
      const { rpc } = createSupabaseMock({
        existingCredits: [
          { id: 9, actor_id: null, character_name: "Rôle libre", game_character_id: null },
          {
            id: 10,
            actor_id: null,
            character_name: "Rôle libre",
            game_character_id: gameCharacterId,
          },
        ],
      });

      expect((await post(gameBody())).status).toBe(200);
      expect(rpc).toHaveBeenCalled();
    });
  });

  describe("linking a film credit to a movie character", () => {
    const roleId = "55555555-5555-4555-8555-555555555555";

    it("sends the movie character to the controlled function once it belongs to the movie", async () => {
      const { rpc, from } = createSupabaseMock();

      const response = await post({ ...validBody(), movie_character_id: roleId });

      expect(response.status).toBe(200);
      expect(from).toHaveBeenCalledWith("movie_characters");
      expect(rpc).toHaveBeenCalledExactlyOnceWith(
        "create_voice_actor_work_link",
        expect.objectContaining({ p_movie_character_id: roleId, p_game_character_id: null }),
      );
    });

    it("stops with the unlinked credit of the same performer and role name instead of adding a twin", async () => {
      const { rpc } = createSupabaseMock({
        existingCredits: [
          {
            id: 9,
            actor_id: 12,
            character_name: " rôle LIBRE",
            game_character_id: null,
            movie_character_id: null,
          },
        ],
      });

      const response = await post({ ...validBody(), movie_character_id: roleId });

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        data: { code: "unlinked_credit_exists", work_id: 9 },
      });
      expect(rpc).not.toHaveBeenCalled();
    });

    it("lets a credit that already has the movie character through, and credits of other roles", async () => {
      const { rpc } = createSupabaseMock({
        existingCredits: [
          {
            id: 9,
            actor_id: 12,
            character_name: "Rôle libre",
            game_character_id: null,
            movie_character_id: roleId,
          },
          {
            id: 10,
            actor_id: 12,
            character_name: "Rôle libre",
            game_character_id: null,
            movie_character_id: null,
          },
        ],
      });

      expect((await post({ ...validBody(), movie_character_id: roleId })).status).toBe(200);
      expect(rpc).toHaveBeenCalled();
    });

    it("keeps the plain call when no movie character is sent", async () => {
      const { rpc } = createSupabaseMock();

      expect((await post(validBody())).status).toBe(200);
      expect(rpc.mock.calls[0]?.[1]).not.toHaveProperty("p_movie_character_id");
    });

    it("refuses a movie character of another movie before any write", async () => {
      const { rpc, from } = createSupabaseMock();
      from.mockImplementation((table: string) =>
        table === "movie_characters"
          ? query({ data: null, error: null })
          : query({ data: { id: 41 }, error: null }),
      );

      const response = await post({ ...validBody(), movie_character_id: roleId });

      expect(response.status).toBe(422);
      expect(rpc).not.toHaveBeenCalled();
    });

    it("rejects a movie character on another media type or with a bad id", async () => {
      const { rpc } = createSupabaseMock();

      expect(
        (
          await post({
            ...validBody(),
            media_type: "tv",
            movie_character_id: roleId,
          })
        ).status,
      ).toBe(400);
      expect((await post({ ...validBody(), movie_character_id: "x" })).status).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
    });
  });

  describe("linking a show credit to a show character", () => {
    const roleId = "66666666-6666-4666-8666-666666666666";
    const showBody = () => ({ ...validBody(), media_type: "tv", show_character_id: roleId });

    it("sends the show character to the controlled function once it belongs to the show", async () => {
      const { rpc, from } = createSupabaseMock();

      const response = await post(showBody());

      expect(response.status).toBe(200);
      expect(from).toHaveBeenCalledWith("show_characters");
      expect(rpc).toHaveBeenCalledExactlyOnceWith(
        "create_voice_actor_work_link",
        expect.objectContaining({ p_show_character_id: roleId, p_game_character_id: null }),
      );
    });

    it("refuses a show character of another show before any write", async () => {
      const { rpc, from } = createSupabaseMock();
      from.mockImplementation((table: string) =>
        table === "show_characters"
          ? query({ data: null, error: null })
          : query({ data: { id: 41 }, error: null }),
      );

      expect((await post(showBody())).status).toBe(422);
      expect(rpc).not.toHaveBeenCalled();
    });

    it("rejects a show character on another media type, with a movie character, or with a bad id", async () => {
      const { rpc } = createSupabaseMock();
      const movieRole = "55555555-5555-4555-8555-555555555555";

      expect((await post({ ...validBody(), show_character_id: roleId })).status).toBe(400);
      expect((await post({ ...showBody(), movie_character_id: movieRole })).status).toBe(400);
      expect((await post({ ...showBody(), show_character_id: "x" })).status).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
    });

    it("stops with the unlinked credit of the same performer and role name instead of adding a twin", async () => {
      const { rpc } = createSupabaseMock({
        existingCredits: [
          {
            id: 9,
            actor_id: 12,
            character_name: " rôle LIBRE",
            game_character_id: null,
            movie_character_id: null,
            show_character_id: null,
          },
        ],
      });

      const response = await post(showBody());

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        data: { code: "unlinked_credit_exists", work_id: 9 },
      });
      expect(rpc).not.toHaveBeenCalled();
    });
  });

  it("rejects impersonation and protected fields before a mutation", async () => {
    const { rpc } = createSupabaseMock();

    const response = await post({
      ...validBody(),
      targetUserId: "someone-else",
    });

    expect(response.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects invalid performance values before a mutation", async () => {
    const { rpc } = createSupabaseMock();

    const response = await post({ ...validBody(), performance: "admin" });

    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects invalid media types and dubbing languages before provider access", async () => {
    const { rpc } = createSupabaseMock();

    const mediaTypeResponse = await post({
      ...validBody(),
      media_type: "book",
    });
    const languageResponse = await post({
      ...validBody(),
      dubbing_language: "xx-XX",
    });

    expect(mediaTypeResponse.status).toBe(400);
    expect(languageResponse.status).toBe(400);
    expect(routeMocks.fetchMediaDetails).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects actor ids that do not belong to the selected movie", async () => {
    const { rpc } = createSupabaseMock();

    const response = await post({ ...validBody(), actor_id: 999 });

    expect(response.status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("lets a contributor who is not linked to the actor add a credit and notifies admins", async () => {
    const { rpc } = createSupabaseMock({ ownership: false });

    const response = await post(validBody());

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledOnce();
    expect(routeMocks.notifyContributionEdit).toHaveBeenCalledOnce();
  });

  it("rejects blocked accounts before external media-provider lookups", async () => {
    routeMocks.requireUser.mockReturnValue({
      id: "blocked-user",
      app_metadata: { role: "user", blocked: true },
    });
    const { rpc } = createSupabaseMock();

    const response = await post(validBody());

    expect(response.status).toBe(403);
    expect(routeMocks.fetchMediaDetails).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("maps a database ownership denial to forbidden", async () => {
    const { rpc } = createSupabaseMock({
      rpcResult: { data: null, error: { code: "42501" } },
    });

    const response = await post(validBody());

    expect(response.status).toBe(403);
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("returns an idempotent retry result from the same stable request id", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            work_id: 73,
            project_id: 25,
            audit_log_id: "audit-work-1",
            replayed: false,
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [
          {
            work_id: 73,
            project_id: 25,
            audit_log_id: "audit-work-1",
            replayed: true,
          },
        ],
        error: null,
      });
    const from = vi.fn((table: string) =>
      table === "voice_actors"
        ? query({ data: { id: 41 }, error: null })
        : query({ data: { id: 73, voice_actor_id: 41 }, error: null }),
    );
    routeMocks.useSupabaseAdmin.mockReturnValue({ from, rpc });

    const first = await post(validBody());
    const second = await post(validBody());

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({
      replayed: true,
      auditLogId: "audit-work-1",
    });
    expect(rpc.mock.calls.map(([name, args]) => [name, args.p_request_id])).toEqual([
      ["create_voice_actor_work_link", requestId],
      ["create_voice_actor_work_link", requestId],
    ]);
  });

  it("does not report success when the RPC fails internally", async () => {
    const { rpc } = createSupabaseMock({
      rpcResult: { data: null, error: { code: "XX000" } },
    });

    const response = await post(validBody());

    expect(response.status).toBe(500);
    expect(rpc).toHaveBeenCalledOnce();
  });

  it.each(["40001", "PT409"])("maps a stale work link (%s) to a conflict", async (code) => {
    createSupabaseMock({ rpcResult: { data: null, error: { code } } });

    const response = await post(validBody());

    expect(response.status).toBe(409);
  });
});
