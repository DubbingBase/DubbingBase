import { createApp, createError, defineEventHandler, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => {
  const query: Record<string, unknown> = {};
  return {
    useSupabaseAdmin: vi.fn(),
    query,
  };
});

vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));

let handler: typeof import("../../api/characters.get").default;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("getQuery", () => routeMocks.query);
  handler = (await import("../../api/characters.get")).default;
});

afterAll(() => vi.unstubAllGlobals());

function mockDatabase() {
  const rows = [
    {
      id: "44444444-4444-4444-8444-444444444444",
      name: "Homer Simpson",
      localized_names: { es: "Homero" },
      role_count: 8,
    },
  ];
  const rpc = vi.fn(() =>
    Object.assign(Promise.resolve({ data: rows, error: null }), { abortSignal: vi.fn() }),
  );
  routeMocks.useSupabaseAdmin.mockReturnValue({ rpc });
  return rpc;
}

async function search(): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => handler(event)),
  );
  return toWebHandler(app)(new Request("http://localhost/x"));
}

beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.query = {};
});

describe("GET /api/characters", () => {
  it("searches through the database function and shows the label of the visitor's locale", async () => {
    const rpc = mockDatabase();
    routeMocks.query = { q: "Home", locale: "es-ES" };

    const body = await (await search()).json();

    expect(rpc).toHaveBeenCalledWith("search_characters", {
      p_query: "Home",
      p_limit: expect.any(Number),
    });
    expect(body.characters).toEqual([
      {
        id: "44444444-4444-4444-8444-444444444444",
        name: "Homero",
        defaultName: "Homer Simpson",
        // Game, movie and show roles together.
        roleCount: 8,
      },
    ]);
  });

  it("passes the text as is, since the database folds accents and punctuation", async () => {
    const rpc = mockDatabase();
    routeMocks.query = { q: "Mario (Baby), the: one" };

    await search();

    expect(rpc).toHaveBeenCalledWith("search_characters", {
      p_query: "Mario (Baby), the: one",
      p_limit: expect.any(Number),
    });
  });

  it("reports a database failure as a 500 instead of an empty list", async () => {
    const rpc = vi.fn(() =>
      Object.assign(Promise.resolve({ data: null, error: { code: "XX000" } }), {
        abortSignal: vi.fn(),
      }),
    );
    routeMocks.useSupabaseAdmin.mockReturnValue({ rpc });
    routeMocks.query = { q: "Ciri" };

    expect((await search()).status).toBe(500);
  });

  it.each([[undefined], ["a"], ["x".repeat(101)]])("rejects search text %j", async (text) => {
    mockDatabase();
    routeMocks.query = { q: text };

    expect((await search()).status).toBe(400);
  });
});
