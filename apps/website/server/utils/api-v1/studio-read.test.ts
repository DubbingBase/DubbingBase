import { createApp, createRouter, toWebHandler } from "h3";
import { beforeEach, expect, it, vi } from "vitest";
import read from "../../api/v1/studios/[id].get";

const mocks = vi.hoisted(() => ({
  authenticateApiToken: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  contains: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock("./tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tokens")>()),
  authenticateApiToken: mocks.authenticateApiToken,
}));
vi.mock("../db/client", () => ({
  useSupabaseAdmin: () => ({ from: () => ({ select: mocks.select }) }),
}));

const router = createRouter();
router.get("/api/v1/studios/:id", read);
const handle = toWebHandler(createApp().use(router));
const studio = {
  id: 4,
  name: "Dubbing Brothers",
  country: "France",
  city: null,
  website_url: null,
  description: "Studio de doublage",
  logo_url: "4/logo.png",
  social_media_links: { twitter: "https://x.com/dubbingbrothers" },
};

function get(id = "4"): Promise<Response> {
  return handle(
    new Request(`http://localhost/api/v1/studios/${id}`, {
      headers: { authorization: "Bearer dbk_live_test" },
    }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "admin",
    scopes: ["credits:read"],
  });
  mocks.select.mockReturnValue({ eq: mocks.eq });
  mocks.eq.mockReturnValue({ contains: mocks.contains });
  mocks.contains.mockReturnValue({ maybeSingle: mocks.maybeSingle });
});

it("returns the whole studio", async () => {
  mocks.maybeSingle.mockResolvedValue({ data: studio, error: null });
  const response = await get();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(studio);
  expect(mocks.select).toHaveBeenCalledWith(
    "id, name, country, city, website_url, description, logo_url, social_media_links",
  );
  expect(mocks.eq).toHaveBeenCalledWith("id", 4);
});

it("answers 404 for an unknown studio", async () => {
  mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
  expect((await get("999")).status).toBe(404);
});

it("requires credits:read", async () => {
  mocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "admin",
    scopes: ["studios:update"],
  });
  expect((await get()).status).toBe(403);
  expect(mocks.select).not.toHaveBeenCalled();
});

it("rejects a bad id", async () => {
  expect((await get("abc")).status).toBe(400);
  expect(mocks.select).not.toHaveBeenCalled();
});
