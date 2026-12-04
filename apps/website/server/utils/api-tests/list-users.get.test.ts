import { createApp, createError, defineEventHandler, getQuery, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getUserById: vi.fn(),
  listUsers: vi.fn(),
}));

vi.mock("../auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("../db/client", () => ({ useSupabaseAdmin: () => ({ auth: { admin: mocks } }) }));

let get: (request: Request) => Promise<Response>;
const userId = "8947df06-8d81-47a2-8591-0e484fd6ede9";
const accountLink = `http://localhost/?projection=admin-list&user=${userId}`;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("getQuery", getQuery);
  const app = createApp();
  app.use("/", (await import("../../api/list_users.get")).default);
  get = toWebHandler(app);
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAdmin.mockReturnValue({ id: "admin" });
});

afterAll(() => vi.unstubAllGlobals());

describe("contributor account lookup", () => {
  it("finds the exact user without fetching the list", async () => {
    mocks.getUserById.mockResolvedValue({
      data: {
        user: {
          id: userId,
          email: "editor@example.test",
          created_at: "2026-12-01",
          app_metadata: { role: "user", unrelated: "private" },
        },
      },
      error: null,
    });

    const response = await get(new Request(accountLink));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      users: [
        {
          id: userId,
          email: "editor@example.test",
          created_at: "2026-12-01",
          app_metadata: { role: "user", blocked: false, trusted: false },
        },
      ],
    });
    expect(mocks.getUserById).toHaveBeenCalledExactlyOnceWith(userId);
    expect(mocks.listUsers).not.toHaveBeenCalled();
  });

  it("rejects non-admin access before looking up the user", async () => {
    mocks.requireAdmin.mockRejectedValue(createError({ statusCode: 403 }));

    expect((await get(new Request(accountLink))).status).toBe(403);
    expect(mocks.getUserById).not.toHaveBeenCalled();
  });

  it("returns an empty result when the contributor account has been deleted", async () => {
    mocks.getUserById.mockResolvedValue({ data: { user: null }, error: { status: 404 } });

    const response = await get(new Request(accountLink));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ users: [] });
  });

  it("rejects an invalid user ID before looking up the user", async () => {
    const response = await get(new Request("http://localhost/?projection=admin-list&user=invalid"));

    expect(response.status).toBe(400);
    expect(mocks.getUserById).not.toHaveBeenCalled();
  });
});
