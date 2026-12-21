import { createApp, createError, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  rpc: vi.fn(),
  runTask: vi.fn(),
}));

vi.mock("../auth", () => ({ requireAdmin: routeMocks.requireAdmin }));
vi.mock("../db/client", () => ({
  useSupabaseAdmin: () => ({ rpc: routeMocks.rpc }),
}));

let handler: typeof import("../../api/admin/queue/prioritize.post").default;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  vi.stubGlobal("runTask", routeMocks.runTask);
  handler = (await import("../../api/admin/queue/prioritize.post")).default;
});

beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.requireAdmin.mockReturnValue({ id: "admin-u1" });
  routeMocks.rpc.mockResolvedValue({ data: true, error: null });
  routeMocks.runTask.mockResolvedValue({ result: "success" });
});

afterAll(() => vi.unstubAllGlobals());

async function post(body: unknown): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => handler(event)),
  );
  return toWebHandler(app)(
    new Request("http://localhost/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("POST /api/admin/queue/prioritize", () => {
  it("promotes the request and starts draining right away", async () => {
    const response = await post({ id: 12, queueName: "wiki_scan" });

    expect(response.status).toBe(200);
    expect(routeMocks.rpc).toHaveBeenCalledWith("prioritize_media_queue_item", {
      p_id: 12,
      p_queue_name: "wiki_scan",
    });
    await vi.waitFor(() =>
      expect(routeMocks.runTask).toHaveBeenCalledWith("dispatcher", expect.anything()),
    );
  });

  it("is refused to anyone who is not an admin", async () => {
    routeMocks.requireAdmin.mockImplementation(() => {
      throw createError({ statusCode: 403, message: "Admin access required" });
    });

    expect((await post({ id: 12, queueName: "wiki_scan" })).status).toBe(403);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    { id: 0, queueName: "wiki_scan" },
    { id: 1.5, queueName: "wiki_scan" },
    { id: 12, queueName: "wiki_check" },
    { id: 12, queueName: "wiki_scan", extra: true },
  ])("rejects an invalid request %j", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(routeMocks.rpc).not.toHaveBeenCalled();
  });

  it("reports a request that is no longer waiting", async () => {
    routeMocks.rpc.mockResolvedValue({ data: false, error: null });

    const response = await post({ id: 12, queueName: "wiki_extract" });

    expect(response.status).toBe(409);
    expect(routeMocks.runTask).not.toHaveBeenCalled();
  });
});
