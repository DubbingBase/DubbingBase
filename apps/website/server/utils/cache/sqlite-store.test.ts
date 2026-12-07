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

  it("stores binary values until they expire", () => {
    vi.useFakeTimers();
    const cache = createCache();
    const bytes = new Uint8Array([0, 137, 80, 78, 71, 255]);
    cache.blob.put("image", bytes, 60);
    expect(cache.blob.get("image")?.value).toEqual(bytes);
    expect(cache.blob.get("other")).toBeNull();

    vi.advanceTimersByTime(61_000);
    expect(cache.blob.get("image")).toBeNull();
  });

  it("keeps only the newest binary values", () => {
    const cache = createCache();
    for (let i = 0; i < 2005; i++) cache.blob.put(`image-${i}`, new Uint8Array([i % 256]), 60 + i);
    expect(cache.blob.get("image-0")).toBeNull();
    expect(cache.blob.get("image-2004")).not.toBeNull();
  });

  it("limits search payload size and expires results after 24 hours", () => {
    vi.useFakeTimers();
    const cache = createCache();
    cache.search.put("games", '[{"id":21}]');
    cache.search.put("large", "🎮".repeat(40_000));
    expect(cache.search.get("games")).toEqual({
      value: '[{"id":21}]',
      expiresAt: Date.now() + 86_400_000,
    });
    expect(cache.search.get("large")).toBeNull();

    vi.advanceTimersByTime(86_399_999);
    expect(cache.search.get("games")).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(cache.search.get("games")).toBeNull();
  });

  it("keeps search storage bounded", () => {
    vi.useFakeTimers();
    const cache = createCache();
    for (let i = 0; i < 2001; i++) {
      cache.search.put(`search-${i}`, "[]");
      vi.advanceTimersByTime(1);
    }
    expect(cache.search.get("search-0")).toBeNull();
    expect(cache.search.get("search-2000")?.value).toBe("[]");
  });
});
