import { createApp, createRouter, toWebHandler } from "h3";
import { beforeEach, expect, it, vi } from "vitest";
import studios from "../../api/v1/studios/index.get";

const mocks = vi.hoisted(() => ({
  authenticateApiToken: vi.fn(),
  useSupabaseAdmin: vi.fn(),
  result: vi.fn(),
  builder: {
    select: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    gt: vi.fn(),
    ilike: vi.fn(),
    contains: vi.fn(),
  },
}));

vi.mock("./tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tokens")>()),
  authenticateApiToken: mocks.authenticateApiToken,
}));
vi.mock("../db/client", () => ({ useSupabaseAdmin: mocks.useSupabaseAdmin }));

const router = createRouter();
router.get("/api/v1/studios", studios);
const handle = toWebHandler(createApp().use(router));

const row = (id: number, name: string) => ({
  id,
  name,
  country: null,
  city: null,
  website_url: null,
});

function get(query = ""): Promise<Response> {
  return handle(
    new Request(`http://localhost/api/v1/studios${query}`, {
      headers: { authorization: "Bearer dbk_live_test" },
    }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authenticateApiToken.mockResolvedValue({ userId: "admin", scopes: ["credits:read"] });
  const { builder } = mocks;
  // The query builder is awaited at the end of the chain: resolve it through `result`.
  const chain = {
    ...builder,
    then: (resolve: (value: unknown) => unknown) => resolve(mocks.result()),
  };
  for (const name of ["select", "order", "limit", "gt", "ilike", "contains"] as const) {
    builder[name].mockReturnValue(chain);
  }
  mocks.useSupabaseAdmin.mockReturnValue({ from: () => chain });
  mocks.result.mockReturnValue({ data: [], error: null });
});

it("requires credits:read", async () => {
  mocks.authenticateApiToken.mockResolvedValue({ userId: "admin", scopes: ["voice-actors:read"] });
  expect((await get()).status).toBe(403);
  expect(mocks.useSupabaseAdmin).not.toHaveBeenCalled();
});

it("lists studios and pages with next_cursor", async () => {
  mocks.result.mockReturnValue({
    data: [row(3, "Dubbing Brothers"), row(9, "Studio Lab"), row(12, "SDI Media")],
    error: null,
  });
  const response = await get("?limit=2");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    data: [row(3, "Dubbing Brothers"), row(9, "Studio Lab")],
    next_cursor: "9",
  });
  expect(mocks.builder.limit).toHaveBeenCalledWith(3);
});

it("returns a null cursor on the last page", async () => {
  mocks.result.mockReturnValue({ data: [row(3, "Dubbing Brothers")], error: null });
  expect(await (await get()).json()).toEqual({
    data: [row(3, "Dubbing Brothers")],
    next_cursor: null,
  });
});

it("filters every word of q on the name and resumes after a cursor", async () => {
  await get("?q=dubbing%20brothers&after=5");
  expect(mocks.builder.ilike.mock.calls).toEqual([
    ["name", "%dubbing%"],
    ["name", "%brothers%"],
  ]);
  expect(mocks.builder.gt).toHaveBeenCalledWith("id", 5);
});

it("strips filter syntax from q", async () => {
  await get(`?q=${encodeURIComponent("a,name.eq.x%")}`);
  for (const [, pattern] of mocks.builder.ilike.mock.calls) {
    expect(pattern).toMatch(/^%[\p{L}\p{N}'-]+%$/u);
  }
});

it.each(["?q=a", "?limit=0", "?limit=101", "?after=0"])("rejects %s", async (query) => {
  expect((await get(query)).status).toBe(400);
  expect(mocks.useSupabaseAdmin).not.toHaveBeenCalled();
});
