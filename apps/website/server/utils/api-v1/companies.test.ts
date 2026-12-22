import { createApp, createRouter, toWebHandler } from "h3";
import { beforeEach, expect, it, vi } from "vitest";
import read from "../../api/v1/companies/[id].get";

const mocks = vi.hoisted(() => ({
  authenticateApiToken: vi.fn(),
  company: vi.fn(),
  links: vi.fn(),
}));

vi.mock("./tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tokens")>()),
  authenticateApiToken: mocks.authenticateApiToken,
}));
vi.mock("../db/client", () => ({
  useSupabaseAdmin: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => (table === "companies" ? { maybeSingle: mocks.company } : { order: mocks.links }),
      }),
    }),
  }),
}));

const router = createRouter();
router.get("/api/v1/companies/:id", read);
const handle = toWebHandler(createApp().use(router));
const company = {
  id: 1,
  name: "VTech",
  country: "France",
  city: null,
  website_url: null,
  description: null,
  logo_url: "5/logo.png",
  social_media_links: null,
};

function get(): Promise<Response> {
  return handle(
    new Request("http://localhost/api/v1/companies/1", {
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
});

it("returns the company with the public path of each of its media", async () => {
  mocks.company.mockResolvedValue({ data: company, error: null });
  mocks.links.mockResolvedValue({
    data: [{ media: { kind: "toy", content_id: 1 } }],
    error: null,
  });
  const response = await get();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    ...company,
    media: [{ type: "toys", id: 1, path: "/api/v1/toys/1" }],
  });
});

it("answers 404 for an unknown company", async () => {
  mocks.company.mockResolvedValue({ data: null, error: null });
  const response = await get();
  expect(response.status).toBe(404);
  expect(mocks.links).not.toHaveBeenCalled();
});
