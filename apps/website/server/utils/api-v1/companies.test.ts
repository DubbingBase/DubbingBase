import { createApp, createRouter, toWebHandler } from "h3";
import { beforeEach, expect, it, vi } from "vitest";
import create from "../../api/v1/companies/index.post";
import update from "../../api/v1/companies/[id].patch";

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
router.post("/api/v1/companies", create);
router.patch("/api/v1/companies/:id", update);
const handle = toWebHandler(createApp().use(router));

function send(method: string, path: string, body: unknown): Promise<Response> {
  return handle(
    new Request(`http://localhost/api/v1/companies${path}`, {
      method,
      headers: {
        authorization: "Bearer dbk_live_test",
        "content-type": "application/json",
        "idempotency-key": "11111111-1111-4111-8111-111111111111",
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
    scopes: ["companies:create", "companies:update"],
  });
});

it("creates a company with its roles", async () => {
  mocks.rpc.mockResolvedValue({
    data: { created: true, replayed: false, studio_id: 9, duplicates: [] },
    error: null,
  });
  const response = await send("POST", "", { name: "VTech", roles: ["manufacturer"] });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ company_id: 9, replayed: false });
  expect(mocks.rpc).toHaveBeenCalledWith(
    "api_create_company",
    expect.objectContaining({ p_updates: { name: "VTech", roles: ["manufacturer"] } }),
  );
});

it.each([[{ name: "VTech" }], [{ name: "VTech", roles: [] }], [{ name: "VTech", roles: ["x"] }]])(
  "refuses %j without writing",
  async (body) => {
    expect((await send("POST", "", body)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  },
);

it("requires companies:update to change roles", async () => {
  mocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "admin",
    scopes: ["studios:update"],
  });
  expect((await send("PATCH", "/9", { roles: ["studio"] })).status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
