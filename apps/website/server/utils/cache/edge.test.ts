import { afterEach, describe, expect, it, vi } from "vitest";
import type { HttpCacheStore } from "./sqlite-store";

const storeMocks: { http: HttpCacheStore | null } = vi.hoisted(() => ({ http: null }));
vi.mock("./sqlite-store", () => ({
  getSqliteCache: () => (storeMocks.http ? { http: storeMocks.http } : null),
}));

import { edgeCache, fetchWithEdgePostCache, recallStale, rememberStale } from "./edge";

afterEach(() => {
  storeMocks.http = null;
});

describe("edgeCache", () => {
  it("asks for the lifetime of successful responses", () => {
    expect(edgeCache(3600)).toEqual({ providerCacheTtl: 3600 });
  });

  it("is a no-op for a zero lifetime", () => {
    expect(edgeCache(0)).toEqual({});
  });
});

function fakeStore(): HttpCacheStore {
  const store = new Map<string, Response>();
  return {
    match: async (request: Request) => store.get(request.url)?.clone(),
    put: async (request: Request, response: Response) => {
      store.set(request.url, response);
    },
  };
}

describe("fetchWithEdgePostCache", () => {
  it("serves a repeat POST from the store and stores only 2xx", async () => {
    storeMocks.http = fakeStore();
    const send = vi.fn(async () => new Response(JSON.stringify([{ id: 1 }])));

    const first = await fetchWithEdgePostCache("igdb:games:abc", 3600, send);
    const second = await fetchWithEdgePostCache("igdb:games:abc", 3600, send);

    expect(await first.json()).toEqual([{ id: 1 }]);
    expect(await second.json()).toEqual([{ id: 1 }]);
    expect(send).toHaveBeenCalledTimes(1);

    const failing = vi.fn(async () => new Response("", { status: 503 }));
    await fetchWithEdgePostCache("igdb:games:down", 3600, failing);
    await fetchWithEdgePostCache("igdb:games:down", 3600, failing);
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it("passes straight through without a store or with a zero lifetime", async () => {
    const send = vi.fn(async () => new Response("[]"));
    await fetchWithEdgePostCache("x", 3600, send);
    storeMocks.http = fakeStore();
    await fetchWithEdgePostCache("x", 0, send);
    await fetchWithEdgePostCache("x", 0, send);
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe("stale copies", () => {
  it("recalls what was remembered and is a no-op without a store", async () => {
    await rememberStale("a", '{"id":1}', 60);
    await expect(recallStale("a")).resolves.toBeNull();

    storeMocks.http = fakeStore();
    await rememberStale("a", '{"id":1}', 60);
    await expect((await recallStale("a"))?.json()).resolves.toEqual({ id: 1 });
    await expect(recallStale("b")).resolves.toBeNull();
  });
});
