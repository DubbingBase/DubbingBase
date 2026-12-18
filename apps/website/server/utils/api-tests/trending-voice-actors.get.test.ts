import {
  createApp,
  createError,
  defineEventHandler,
  getQuery,
  toWebHandler,
  type EventHandler,
} from "h3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("../db/client", () => ({
  useSupabaseAdmin: () => ({ rpc: mocks.rpc }),
}));

let handler: EventHandler;

beforeAll(async () => {
  vi.stubGlobal("createError", createError);
  vi.stubGlobal("defineEventHandler", defineEventHandler);
  vi.stubGlobal("getQuery", getQuery);
  handler = (await import("../../api/trending/voice-actors.get")).default;
});

beforeEach(() => vi.clearAllMocks());
afterAll(() => vi.unstubAllGlobals());

async function request(path: string): Promise<Response> {
  const app = createApp();
  app.use(
    "/",
    defineEventHandler((event) => handler(event)),
  );
  return toWebHandler(app)(new Request(`http://localhost${path}`));
}

describe("trending voice actors response projection", () => {
  it("keeps the full default response for existing callers", async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          voice_actor: {
            id: 1,
            firstname: "Ada",
            lastname: "Example",
            profile_picture: "ada.jpg",
            bio: "Full biography",
          },
          work_count: 12,
        },
      ],
      error: null,
    });

    const response = await request("/");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      {
        id: 1,
        firstname: "Ada",
        lastname: "Example",
        profile_picture: "ada.jpg",
        bio: "Full biography",
        work_count: 12,
      },
    ]);
    expect(mocks.rpc).toHaveBeenCalledWith("get_trending_voice_actors", {
      limit_param: 10,
      months_param: 6,
    });
  });

  it("returns only the fields used by the homepage rail", async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          voice_actor: {
            id: 1,
            firstname: "Ada",
            lastname: "Example",
            profile_picture: "ada.jpg",
            bio: "Full biography",
          },
          work_count: 12,
        },
      ],
      error: null,
    });

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-15T12:00:00Z"));
    let response: Response;
    try {
      response = await request("/?projection=home");
    } finally {
      vi.useRealTimers();
    }

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("get_trending_voice_actors", {
      limit_param: 10,
      since_param: "2026-02-13T12:00:00.000Z",
    });
    expect(await response.json()).toEqual([
      {
        id: 1,
        firstname: "Ada",
        lastname: "Example",
        profile_picture: "ada.jpg",
        work_count: 12,
      },
    ]);
  });

  it("honors explicit month windows for the homepage projection", async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });

    const response = await request("/?projection=home&months=2");

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("get_trending_voice_actors", {
      limit_param: 10,
      months_param: 2,
    });
  });

  it("marks only the shared homepage rail as publicly cacheable", async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });

    const homeRail = await request("/?projection=home");
    const customWindow = await request("/?projection=home&months=2");
    const fullProjection = await request("/");

    expect(homeRail.headers.get("cache-control")).toContain("max-age=60");
    expect(customWindow.headers.get("cache-control")).toBeNull();
    expect(fullProjection.headers.get("cache-control")).toBeNull();
  });
});
