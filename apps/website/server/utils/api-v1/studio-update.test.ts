import { createApp, createRouter, toWebHandler } from "h3";
import { beforeEach, expect, it, vi } from "vitest";
import update from "../../api/v1/studios/[id].patch";

const mocks = vi.hoisted(() => ({
  authenticateApiToken: vi.fn(),
  rpc: vi.fn(),
  studio: vi.fn(),
  notifyContributionEdit: vi.fn(),
}));

vi.mock("./tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tokens")>()),
  authenticateApiToken: mocks.authenticateApiToken,
}));
vi.mock("../db/client", () => ({
  useSupabaseAdmin: () => {
    const query = { eq: () => query, contains: () => query, maybeSingle: mocks.studio };
    return { rpc: mocks.rpc, from: () => ({ select: () => query }) };
  },
}));
vi.mock("../notifications/contribution", () => ({
  notifyContributionEdit: mocks.notifyContributionEdit,
}));

const router = createRouter();
router.patch("/api/v1/studios/:id", update);
const handle = toWebHandler(createApp().use(router));
const key = "11111111-1111-4111-8111-111111111111";
const record = {
  id: 3,
  name: "Studio Anatole",
  country: "France",
  city: "Paris",
  website_url: null,
  description: null,
  logo_url: null,
  social_media_links: null,
};
const saved = { changed: true, replayed: false, record, duplicates: [] };

function patch(body: unknown, id = "3", headers: Record<string, string> = {}): Promise<Response> {
  return handle(
    new Request(`http://localhost/api/v1/studios/${id}`, {
      method: "PATCH",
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
  mocks.studio.mockResolvedValue({ data: { id: 4 }, error: null });
  mocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "admin",
    scopes: ["studios:update"],
  });
});

it("requires studios:update", async () => {
  mocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "admin",
    scopes: ["studios:create", "credits:update"],
  });
  expect((await patch({ city: "Paris" })).status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("sends only the given fields and returns the whole studio", async () => {
  mocks.rpc.mockResolvedValue({ data: saved, error: null });
  const response = await patch({ city: " Paris ", website_url: null });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    path: "/studio/3",
    changed: true,
    replayed: false,
    record,
  });
  expect(mocks.rpc).toHaveBeenCalledWith("api_update_studio", {
    p_actor_id: "admin",
    p_studio_id: 3,
    p_request_id: key,
    p_updates: { city: "Paris", website_url: null },
  });
  expect(mocks.notifyContributionEdit).toHaveBeenCalledTimes(1);
});

it.each([
  { ...saved, changed: false },
  { ...saved, replayed: true },
])("does not notify when nothing new was written (%#)", async (data) => {
  mocks.rpc.mockResolvedValue({ data, error: null });
  expect((await patch({ city: "Paris" })).status).toBe(200);
  expect(mocks.notifyContributionEdit).not.toHaveBeenCalled();
});

it("refuses another studio's name with 409 duplicate_candidate", async () => {
  const match = { id: 2, name: "VSI Paris", country: "France", city: null, website_url: null };
  mocks.rpc.mockResolvedValue({
    data: { changed: false, replayed: false, record: null, duplicates: [match] },
    error: null,
  });
  const response = await patch({ name: "vsi-paris" });
  expect(response.status).toBe(409);
  const payload = await response.json();
  expect(payload.error.code).toBe("duplicate_candidate");
  expect(payload.error.duplicates).toEqual([{ ...match, path: "/api/v1/companies/2" }]);
  expect(mocks.notifyContributionEdit).not.toHaveBeenCalled();
});

it.each([
  [{}],
  [{ name: null }],
  [{ name: " " }],
  [{ unknown: 1 }],
  [{ logo_url: "https://example.com/x.png" }],
  [{ website_url: "javascript:alert(1)" }],
  [{ social_media_links: { myspace: "https://example.com" } }],
])("rejects %j before calling the database", async (body) => {
  expect((await patch(body)).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("rejects a bad id and a malformed Idempotency-Key", async () => {
  expect((await patch({ city: "Paris" }, "abc")).status).toBe(400);
  expect((await patch({ city: "Paris" }, "3", { "idempotency-key": "nope" })).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it.each([
  ["42501", 403],
  ["P0002", 404],
  ["22023", 422],
  ["23505", 409],
  ["XX000", 500],
])("maps database error %s to HTTP %i", async (code, status) => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code, message: "boom" } });
  expect((await patch({ city: "Paris" })).status).toBe(status);
});

it("answers 404 for a company that is not a studio, without writing", async () => {
  mocks.studio.mockResolvedValue({ data: null, error: null });
  const response = await patch({ city: "Lyon" });
  expect(response.status).toBe(404);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
