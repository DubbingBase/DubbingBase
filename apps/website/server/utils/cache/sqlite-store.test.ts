import { afterEach, describe, expect, it, vi } from "vitest";
import { SqliteCache } from "./sqlite-store";

function createCache(): SqliteCache {
  return new SqliteCache(new (process.getBuiltinModule("node:sqlite").DatabaseSync)(":memory:"));
}

afterEach(() => vi.useRealTimers());

describe("SqliteCache", () => {
  it("stores JSON values until they expire", async () => {
    vi.useFakeTimers();
    const cache = createCache();
    await cache.kv.put("k", JSON.stringify({ a: 1 }), { expirationTtl: 60 });
    expect(await cache.kv.get("k", { type: "json" })).toEqual({ a: 1 });

    vi.advanceTimersByTime(61_000);
    expect(await cache.kv.get("k", { type: "json" })).toBeNull();
  });

  it("serves a cached response by URL until its max-age passes", async () => {
    vi.useFakeTimers();
    const cache = createCache();
    const request = new Request("https://edge-cache.invalid/x");
    await cache.http.put(
      request,
      new Response('{"ok":true}', {
        headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=30" },
      }),
    );
    expect(await (await cache.http.match(request))?.json()).toEqual({ ok: true });

    vi.advanceTimersByTime(31_000);
    expect(await cache.http.match(request)).toBeUndefined();
  });
});
