import { createApp, createRouter, toWebHandler } from "h3";
import { beforeEach, expect, it, vi } from "vitest";
import create from "../../api/v1/studios/index.post";

const mocks = vi.hoisted(() => ({
  authenticateApiToken: vi.fn(),
  rpc: vi.fn(),
  notifyContributionEdit: vi.fn(),
}));

vi.mock("./tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tokens")>()),
  authenticateApiToken: mocks.authenticateApiToken,
}));
vi.mock("../db/client", () => ({ useSupabaseAdmin: () => ({ rpc: mocks.rpc }) }));
vi.mock("../notifications/contribution", () => ({
  notifyContributionEdit: mocks.notifyContributionEdit,
}));

const router = createRouter();
router.post("/api/v1/studios", create);
const handle = toWebHandler(createApp().use(router));
const key = "11111111-1111-4111-8111-111111111111";

function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return handle(
    new Request("http://localhost/api/v1/studios", {
      method: "POST",
      headers: {
        authorization: "Bearer dbk_live_test",
        "content-type": "application/json",
        "idempotency-key": key,
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "admin",
    scopes: ["studios:create"],
  });
});

it("requires studios:create", async () => {
  mocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "admin",
    scopes: ["credits:create", "credits:read"],
  });
  expect((await post({ name: "Dubbing Brothers" })).status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("creates a studio with every field and sends only what was given", async () => {
  mocks.rpc.mockResolvedValue({
    data: { created: true, replayed: false, studio_id: 41, duplicates: [] },
    error: null,
  });
  const body = {
    name: " Dubbing Brothers ",
    description: "Studio de doublage",
    country: "France",
    city: "Paris",
    website_url: "https://www.dubbingbrothers.com",
    logo_url: "https://example.com/logo.png",
    social_media_links: { twitter: "https://x.com/dubbingbrothers", facebook: null },
  };
  const response = await post(body);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ path: "/studio/41", studio_id: 41, replayed: false });
  expect(mocks.rpc).toHaveBeenCalledWith("api_create_studio", {
    p_actor_id: "admin",
    p_request_id: key,
    p_updates: { ...body, name: "Dubbing Brothers" },
  });
  expect(mocks.notifyContributionEdit).toHaveBeenCalledTimes(1);
});

it("sends only the name when nothing else is given", async () => {
  mocks.rpc.mockResolvedValue({
    data: { created: true, replayed: false, studio_id: 42, duplicates: [] },
    error: null,
  });
  expect((await post({ name: "Studio Lab" })).status).toBe(200);
  expect(mocks.rpc.mock.calls[0]?.[1]).toMatchObject({ p_updates: { name: "Studio Lab" } });
});

it("refuses a name that exists with 409 duplicate_candidate and the matches", async () => {
  const match = {
    id: 3,
    name: "Dubbing Brothers",
    country: "France",
    city: null,
    website_url: null,
  };
  mocks.rpc.mockResolvedValue({
    data: { created: false, replayed: false, studio_id: null, duplicates: [match] },
    error: null,
  });
  const response = await post({ name: "dubbing-brothers" });
  expect(response.status).toBe(409);
  const payload = await response.json();
  expect(payload.error.code).toBe("duplicate_candidate");
  expect(payload.error.duplicates).toEqual([{ ...match, path: "/api/v1/studios/3" }]);
  expect(mocks.notifyContributionEdit).not.toHaveBeenCalled();
});

it("does not notify again on a replay", async () => {
  mocks.rpc.mockResolvedValue({
    data: { created: false, replayed: true, studio_id: 41, duplicates: [] },
    error: null,
  });
  const response = await post({ name: "Dubbing Brothers" });
  expect((await response.json()).replayed).toBe(true);
  expect(mocks.notifyContributionEdit).not.toHaveBeenCalled();
});

it.each([
  [{}],
  [{ name: "" }],
  [{ name: "x".repeat(201) }],
  [{ name: "A", unknown: 1 }],
  [{ name: "A", website_url: "javascript:alert(1)" }],
  [{ name: "A", logo_url: "https://user:pw@example.com/x.png" }],
  [{ name: "A", logo_url: "ftp://example.com/x.png" }],
  [{ name: "A", social_media_links: { myspace: "https://example.com" } }],
  [{ name: "A", country: "x".repeat(101) }],
])("rejects %j before calling the database", async (body) => {
  expect((await post(body)).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it.each([
  ["42501", 403],
  ["22023", 422],
  ["23505", 409],
  ["XX000", 500],
])("maps database error %s to HTTP %i", async (code, status) => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code, message: "boom" } });
  expect((await post({ name: "A" })).status).toBe(status);
});

it("rejects a malformed Idempotency-Key", async () => {
  expect((await post({ name: "A" }, { "idempotency-key": "nope" })).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
