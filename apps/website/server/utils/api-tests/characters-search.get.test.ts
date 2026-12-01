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
      roles: [{ count: 3 }],
      movieRoles: [{ count: 2 }],
      showRoles: [{ count: 3 }],
    },
  ];
  const or = vi.fn(() => chain);
  const chain = {
    select: vi.fn(() => chain),
    or,
    order: vi.fn(() => chain),
    limit: vi.fn(async () => ({ data: rows, error: null })),
  };
  routeMocks.useSupabaseAdmin.mockReturnValue({ from: vi.fn(() => chain) });
  return or;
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
  it("matches the default name and the label of the visitor's locale", async () => {
    const or = mockDatabase();
    routeMocks.query = { q: "Home", locale: "es-ES" };

    const body = await (await search()).json();

    expect(or).toHaveBeenCalledWith(
      'name.ilike."*Home*",localized_names->>es-ES.ilike."*Home*",localized_names->>es.ilike."*Home*"',
    );
    expect(body.characters).toEqual([
      {
        id: "44444444-4444-4444-8444-444444444444",
        name: "Homero",
        defaultName: "Homer Simpson",
        // Game roles and movie roles together.
        roleCount: 8,
      },
    ]);
  });

  it("keeps punctuation in the searched name by quoting the filter value", async () => {
    const or = mockDatabase();
    routeMocks.query = { q: "Mario (Baby), the: one" };

    await search();

    expect(or).toHaveBeenCalledWith('name.ilike."*Mario (Baby), the: one*"');
  });

  it("escapes quotes and backslashes so the value cannot end its quoting", async () => {
    const or = mockDatabase();
    routeMocks.query = { q: String.raw`a"b\c` };

    await search();

    // `\` is doubled for LIKE, then every `\` and `"` is escaped again for the PostgREST quoting.
    expect(or).toHaveBeenCalledWith(String.raw`name.ilike."*a\"b\\\\c*"`);
  });

  it("matches LIKE wildcards literally", async () => {
    const or = mockDatabase();
    routeMocks.query = { q: "100%_sure" };

    await search();

    expect(or).toHaveBeenCalledWith(String.raw`name.ilike."*100\\%\\_sure*"`);
  });

  it("reports a database failure as a 500 instead of an empty list", async () => {
    const chain = {
      select: vi.fn(() => chain),
      or: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(async () => ({ data: null, error: { code: "XX000" } })),
    };
    routeMocks.useSupabaseAdmin.mockReturnValue({ from: vi.fn(() => chain) });
    routeMocks.query = { q: "Ciri" };

    expect((await search()).status).toBe(500);
  });

  it.each([[undefined], ["a"], ["x".repeat(101)]])("rejects search text %j", async (text) => {
    mockDatabase();
    routeMocks.query = { q: text };

    expect((await search()).status).toBe(400);
  });
});
