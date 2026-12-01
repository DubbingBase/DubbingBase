import { createApp, createError, defineEventHandler, readBody, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  useSupabaseAdmin: vi.fn(),
  requireUser: vi.fn(),
  notifyContributionEdit: vi.fn(),
}));

vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));
vi.mock("../auth", () => ({ requireUser: routeMocks.requireUser }));
vi.mock("../notifications/contribution", () => ({
  notifyContributionEdit: routeMocks.notifyContributionEdit,
}));

let handle: (request: Request) => Promise<Response>;
let rpc: ReturnType<typeof vi.fn>;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("readBody", readBody);
  const handler = (await import("../../api/voice-actor-picture-credit.post")).default;
  const app = createApp();
  app.use("/", handler);
  handle = toWebHandler(app);
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.clearAllMocks();
  routeMocks.requireUser.mockResolvedValue({ id: "user-1", app_metadata: { role: "user" } });
  rpc = vi.fn(async () => ({ data: "audit-1", error: null }));
  routeMocks.useSupabaseAdmin.mockReturnValue({ rpc });
});

const validBody = {
  voice_actor_id: 41,
  expected_picture: "41.jpg",
  picture_author: "Jane Doe",
  picture_license: "cc-by-sa-4.0",
  picture_source_url: null,
};

function send(body: unknown) {
  return handle(
    new Request("http://localhost/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("POST /api/voice-actor-picture-credit", () => {
  it("credits the picture the user saw and notifies the edit", async () => {
    const response = await send(validBody);

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("controlled_set_voice_actor_picture_credit", {
      p_actor_id: "user-1",
      p_voice_actor_id: 41,
      p_expected_picture: "41.jpg",
      p_author: "Jane Doe",
      p_source_url: "",
      p_license: "cc-by-sa-4.0",
    });
    expect(routeMocks.notifyContributionEdit).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a missing voice actor id", { ...validBody, voice_actor_id: "41" }],
    ["no expected picture", { ...validBody, expected_picture: "" }],
    ["no licence", { ...validBody, picture_license: undefined }],
    ["a non-http source", { ...validBody, picture_source_url: "javascript:x" }],
  ])("refuses %s before writing", async (_label, body) => {
    expect((await send(body)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a blocked account", async () => {
    routeMocks.requireUser.mockResolvedValue({ id: "user-1", app_metadata: { blocked: true } });

    expect((await send(validBody)).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["42501", 403],
    ["40001", 409],
  ])("maps database error %s to HTTP %i without notifying", async (code, status) => {
    rpc.mockResolvedValue({ data: null, error: { code } });

    expect((await send(validBody)).status).toBe(status);
    expect(routeMocks.notifyContributionEdit).not.toHaveBeenCalled();
  });
});
