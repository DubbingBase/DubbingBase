import { createApp, createRouter, defineEventHandler, toWebHandler } from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiScope } from "../../../shared/api-scopes";

const routeMocks = vi.hoisted(() => ({
  authenticateApiToken: vi.fn(),
  useSupabaseAdmin: vi.fn(),
}));

vi.mock("../api-v1/tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-v1/tokens")>()),
  authenticateApiToken: routeMocks.authenticateApiToken,
}));
vi.mock("../db/client", () => ({ useSupabaseAdmin: routeMocks.useSupabaseAdmin }));

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

let handle: (request: Request) => Promise<Response>;
let upload: ReturnType<typeof vi.fn>;
let remove: ReturnType<typeof vi.fn>;
let rpc: ReturnType<typeof vi.fn>;
let actor: { id: number; profile_picture: string | null } | null;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  const route = await import("../../api/v1/voice-actors/[id]/picture.post");
  const router = createRouter();
  router.post("/voice-actors/:id/picture", route.default);
  const app = createApp();
  app.use(router);
  handle = toWebHandler(app);
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.clearAllMocks();
  actor = { id: 2404, profile_picture: null };
  routeMocks.authenticateApiToken.mockResolvedValue({
    tokenId: "token",
    userId: "api-user",
    scopes: ["voice-actors:update"] satisfies ApiScope[],
  });
  upload = vi.fn(async (path: string) => ({ data: { path }, error: null }));
  remove = vi.fn(async () => ({ data: null, error: null }));
  rpc = vi.fn(async () => ({
    data: [{ previous_picture: null, audit_log_id: "audit-1" }],
    error: null,
  }));
  routeMocks.useSupabaseAdmin.mockImplementation(() => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: actor, error: null }) }) }),
    }),
    storage: {
      from: () => ({
        upload,
        remove,
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.example/${path}` } }),
      }),
    },
    rpc,
  }));
});

const fullCredit = {
  picture_author: "Jane Doe",
  picture_license: "cc-by-sa-4.0",
  picture_source_url: "https://commons.wikimedia.org/wiki/File:Jane.jpg",
};

function send(
  options: {
    id?: number;
    bytes?: Uint8Array;
    type?: string;
    field?: string;
    credit?: Record<string, string>;
  } = {},
) {
  const form = new FormData();
  for (const [name, value] of Object.entries(options.credit ?? fullCredit))
    form.append(name, value);
  form.append(
    options.field ?? "file",
    new Blob([options.bytes ?? png], { type: options.type ?? "image/png" }),
    "photo.png",
  );
  return handle(
    new Request(`http://localhost/voice-actors/${options.id ?? 2404}/picture`, {
      method: "POST",
      headers: { authorization: "Bearer dbk_live_test" },
      body: form,
    }),
  );
}

describe("POST /voice-actors/{id}/picture", () => {
  it("stores the image under a new path and swaps it in, as the token's account", async () => {
    const response = await send();

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ voice_actor_id: 2404 });
    expect(body.profile_picture).toMatch(/^2404\/[0-9a-f-]{36}\.png$/);
    expect(body.url).toBe(`https://cdn.example/${body.profile_picture}`);
    expect(upload).toHaveBeenCalledWith(
      body.profile_picture,
      expect.anything(),
      expect.objectContaining({ contentType: "image/png", upsert: false }),
    );
    expect(rpc).toHaveBeenCalledWith("controlled_set_voice_actor_picture", {
      p_actor_id: "api-user",
      p_voice_actor_id: 2404,
      p_new_path: body.profile_picture,
      p_expected_previous: undefined,
      p_author: "Jane Doe",
      p_source_url: "https://commons.wikimedia.org/wiki/File:Jane.jpg",
      p_license: "cc-by-sa-4.0",
    });
    expect(body).toMatchObject({
      picture_author: "Jane Doe",
      picture_source_url: "https://commons.wikimedia.org/wiki/File:Jane.jpg",
      picture_license: "cc-by-sa-4.0",
    });
  });

  it("stores a credit without a source", async () => {
    const response = await send({
      credit: { picture_author: "  Jane Doe ", picture_license: "cc0-1.0" },
    });

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      "controlled_set_voice_actor_picture",
      expect.objectContaining({
        p_author: "Jane Doe",
        p_source_url: undefined,
        p_license: "cc0-1.0",
      }),
    );
  });

  it.each([
    ["no author", { picture_license: "cc0-1.0" }],
    ["no licence", { picture_author: "Jane Doe" }],
    ["an unknown licence", { picture_author: "Jane Doe", picture_license: "all-rights-reserved" }],
    [
      "a source that is not http(s)",
      {
        picture_author: "Jane Doe",
        picture_license: "cc0-1.0",
        picture_source_url: "javascript:x",
      },
    ],
  ])("refuses a credit with %s before touching storage", async (_label, credit) => {
    const response = await send({ credit });

    expect(response.status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it("passes the current picture so a concurrent change is detected", async () => {
    actor = { id: 2404, profile_picture: "2404/old.jpg" };

    await send();

    expect(rpc).toHaveBeenCalledWith(
      "controlled_set_voice_actor_picture",
      expect.objectContaining({ p_expected_previous: "2404/old.jpg" }),
    );
  });

  it("requires the voice-actors:update scope", async () => {
    routeMocks.authenticateApiToken.mockResolvedValue({
      tokenId: "token",
      userId: "api-user",
      scopes: ["voice-actors:read"] satisfies ApiScope[],
    });

    expect((await send()).status).toBe(403);
    expect(upload).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing file part", { field: "photo" }, 400],
    ["bytes that are not the declared image", { bytes: new Uint8Array([1, 2, 3, 4]) }, 415],
    ["a type that is not an image", { type: "application/pdf" }, 415],
    ["an image over 5 MiB", { bytes: new Uint8Array(5 * 1024 * 1024 + 1).fill(0x89) }, 413],
  ])("refuses %s before touching storage", async (_label, options, status) => {
    const bytes =
      "bytes" in options && options.bytes.length > 100
        ? new Uint8Array([...png, ...options.bytes.subarray(png.length)])
        : options.bytes;
    const response = await send({ ...options, ...(bytes ? { bytes } : {}) });

    expect(response.status).toBe(status);
    expect(upload).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 404 for a voice actor that does not exist", async () => {
    actor = null;

    expect((await send()).status).toBe(404);
    expect(upload).not.toHaveBeenCalled();
  });

  it.each([
    ["42501", 403],
    ["40001", 409],
    ["P0002", 404],
  ])("maps database error %s to HTTP %i and removes the staged file", async (code, status) => {
    rpc.mockResolvedValue({ data: null, error: { code } });

    const response = await send();

    expect(response.status).toBe(status);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("reports a storage failure as 502 without saving anything", async () => {
    upload.mockResolvedValue({ data: null, error: new Error("storage down") });

    expect((await send()).status).toBe(502);
    expect(rpc).not.toHaveBeenCalled();
  });
});
