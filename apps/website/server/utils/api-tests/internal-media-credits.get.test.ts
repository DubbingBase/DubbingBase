import {
  createApp,
  createError,
  defineEventHandler,
  getQuery,
  getRequestHeader,
  toWebHandler,
} from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => {
  const roles: { data: unknown[]; error: { code: string } | null } = { data: [], error: null };
  return {
    roles,
    fetchMediaCredits: vi.fn(),
    useTmdbClient: vi.fn(),
    useIgdbClient: vi.fn(),
  };
});

vi.mock("../../utils", () => ({
  useTmdbClient: routeMocks.useTmdbClient,
  useIgdbClient: routeMocks.useIgdbClient,
}));
vi.mock("../db/client", () => ({
  useSupabaseAdmin: () => {
    const chain = {
      select: () => chain,
      not: () => chain,
      eq: () => chain,
      then: (resolve: (value: unknown) => unknown) => resolve(routeMocks.roles),
    };
    return { from: () => chain };
  },
}));
vi.mock("../../utils/game-characters", () => ({
  loadGameCharacterCatalog: vi.fn(),
}));

let handler: typeof import("../../api/internal-media-credits.get").default;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("getQuery", getQuery);
  vi.stubGlobal("getRequestHeader", getRequestHeader);
  handler = (await import("../../api/internal-media-credits.get")).default;
});

beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.roles = { data: [], error: null };
  routeMocks.fetchMediaCredits.mockResolvedValue({ cast: [] });
  routeMocks.useTmdbClient.mockReturnValue({
    fetchMediaCredits: routeMocks.fetchMediaCredits,
  });
});

afterAll(() => vi.unstubAllGlobals());

async function getCredits(acceptLanguage?: string, mediaType = "movie"): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => handler(event)),
  );
  return toWebHandler(app)(
    new Request(`http://localhost/?media_type=${mediaType}&media_id=42`, {
      headers: acceptLanguage ? { "accept-language": acceptLanguage } : {},
    }),
  );
}

describe("GET /api/internal-media-credits", () => {
  it("uses the supported locale from Accept-Language for TMDB credits", async () => {
    const response = await getCredits("ja-JP,ja;q=0.9,en;q=0.8");

    expect(response.status).toBe(200);
    expect(routeMocks.fetchMediaCredits).toHaveBeenCalledWith("movie", 42, "ja-JP");
  });

  it("uses the application default when Accept-Language is unsupported", async () => {
    const response = await getCredits("de-DE,de;q=0.9");

    expect(response.status).toBe(200);
    expect(routeMocks.fetchMediaCredits).toHaveBeenCalledWith("movie", 42, "en-US");
  });

  it("gives a film cast entry the role already registered for it, and leaves the others as TMDB lists them", async () => {
    routeMocks.fetchMediaCredits.mockResolvedValue({
      cast: [
        { id: 19506, cast_id: 40, name: "James Arnold Taylor", character: "Ratchet (voice)" },
        { id: 7, cast_id: 41, name: "David Kaye", character: "Clank (voice)" },
      ],
    });
    routeMocks.roles = { data: [{ id: "role-1", tmdb_cast_id: 40 }], error: null };

    const body = await (await getCredits()).json();

    expect(body.cast).toEqual([
      expect.objectContaining({ id: 19506, movie_character_id: "role-1" }),
      { id: 7, cast_id: 41, name: "David Kaye", character: "Clank (voice)" },
    ]);
  });

  it("still lists the cast when the roles cannot be read", async () => {
    routeMocks.fetchMediaCredits.mockResolvedValue({ cast: [{ id: 7, cast_id: 41 }] });
    routeMocks.roles = { data: [], error: { code: "XX000" } };

    const response = await getCredits();

    expect(response.status).toBe(200);
    expect((await response.json()).cast).toEqual([{ id: 7, cast_id: 41 }]);
  });

  it("gives a show's cast entry the role already registered for its only credit", async () => {
    routeMocks.fetchMediaCredits.mockResolvedValue({
      cast: [
        { id: 1, name: "Billy West", roles: [{ credit_id: "5256c8c219c2956ff604858a" }] },
        {
          id: 2,
          name: "Katey Sagal",
          roles: [{ credit_id: "5256c8c219c2956ff604858b" }],
        },
        {
          id: 3,
          name: "Two Parts",
          roles: [
            { credit_id: "5256c8c219c2956ff604858a" },
            { credit_id: "5256c8c219c2956ff604858c" },
          ],
        },
      ],
    });
    routeMocks.roles = {
      data: [{ id: "role-fry", tmdb_credit_id: "5256c8c219c2956ff604858a" }],
      error: null,
    };

    const response = await getCredits(undefined, "tv");
    const { cast } = await response.json();

    expect(cast[0]).toMatchObject({ id: 1, show_character_id: "role-fry" });
    // No role for the credit, or several characters for the person: the plain TMDB actor.
    expect(cast[1]).not.toHaveProperty("show_character_id");
    expect(cast[2]).not.toHaveProperty("show_character_id");
  });
});
