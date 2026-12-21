import { afterEach, describe, expect, it, vi } from "vitest";
import { SqliteCache, type SqliteCacheLimits } from "./sqlite-store";

function createCache(limits?: SqliteCacheLimits): SqliteCache {
  return new SqliteCache(
    new (process.getBuiltinModule("node:sqlite").DatabaseSync)(":memory:"),
    limits,
  );
}

function jsonResponse(body: string): Response {
  return new Response(body, {
    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" },
  });
}

afterEach(() => vi.useRealTimers());

describe("SqliteCache leases", () => {
  it("lets one claimant win until the lease expires", () => {
    vi.useFakeTimers();
    const cache = createCache();
    expect(cache.acquireLease("dispatcher", 50_000)).toBe(true);
    expect(cache.acquireLease("dispatcher", 50_000)).toBe(false);
    expect(cache.acquireLease("other", 50_000)).toBe(true);

    vi.advanceTimersByTime(50_001);
    expect(cache.acquireLease("dispatcher", 50_000)).toBe(true);
  });
});

describe("SqliteCache owned leases", () => {
  it("lets the holder renew while another holder waits for expiry", () => {
    vi.useFakeTimers();
    const cache = createCache();
    expect(cache.claimOwnedLease("loop", "a", 10_000)).toBe(true);
    expect(cache.claimOwnedLease("loop", "b", 10_000)).toBe(false);

    vi.advanceTimersByTime(8_000);
    expect(cache.claimOwnedLease("loop", "a", 10_000)).toBe(true);
    vi.advanceTimersByTime(8_000);
    expect(cache.claimOwnedLease("loop", "b", 10_000)).toBe(false);

    vi.advanceTimersByTime(3_000);
    expect(cache.claimOwnedLease("loop", "b", 10_000)).toBe(true);
    expect(cache.claimOwnedLease("loop", "a", 10_000)).toBe(false);
  });

  it("hands over at once when the holder releases, and ignores a release by a non-holder", () => {
    vi.useFakeTimers();
    const cache = createCache();
    expect(cache.claimOwnedLease("loop", "a", 60_000)).toBe(true);

    cache.releaseOwnedLease("loop", "b");
    expect(cache.claimOwnedLease("loop", "b", 60_000)).toBe(false);

    cache.releaseOwnedLease("loop", "a");
    expect(cache.claimOwnedLease("loop", "b", 60_000)).toBe(true);
  });
});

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

  it("trims the HTTP and KV tables to their newest rows across several batches", async () => {
    const cache = createCache({ maxHttpRows: 100, maxKvRows: 50 });
    for (let i = 0; i < 1000; i++) {
      await cache.http.put(
        new Request(`https://edge-cache.invalid/${i}`),
        jsonResponse(`{"i":${i}}`),
      );
      await cache.kv.put(`k${i}`, JSON.stringify(i), { expirationTtl: 3600 });
    }

    expect(await cache.sweep()).toBe(900 + 950);

    expect(await cache.http.match(new Request("https://edge-cache.invalid/899"))).toBeUndefined();
    expect(
      await (await cache.http.match(new Request("https://edge-cache.invalid/900")))?.json(),
    ).toEqual({
      i: 900,
    });
    expect(await cache.http.match(new Request("https://edge-cache.invalid/999"))).toBeDefined();
    expect(await cache.kv.get("k949", { type: "json" })).toBeNull();
    expect(await cache.kv.get("k950", { type: "json" })).toBe(950);
    expect(await cache.sweep()).toBe(0);
  });

  it("counts a rewritten key once and keeps it as the newest row", async () => {
    const cache = createCache({ maxHttpRows: 3, maxKvRows: 3 });
    for (const id of ["a", "b", "c", "d"]) {
      await cache.http.put(
        new Request(`https://edge-cache.invalid/${id}`),
        jsonResponse(`"${id}"`),
      );
    }
    // Rewriting "a" moves it to the newest end, so "b" becomes the oldest.
    await cache.http.put(new Request("https://edge-cache.invalid/a"), jsonResponse('"a2"'));
    await cache.sweep();

    expect(await cache.http.match(new Request("https://edge-cache.invalid/b"))).toBeUndefined();
    expect(
      await (await cache.http.match(new Request("https://edge-cache.invalid/a")))?.json(),
    ).toBe("a2");
    expect(await cache.http.match(new Request("https://edge-cache.invalid/c"))).toBeDefined();
    expect(await cache.http.match(new Request("https://edge-cache.invalid/d"))).toBeDefined();
  });

  it("still drops expired binary and search rows in the sweep", async () => {
    vi.useFakeTimers();
    const cache = createCache();
    cache.blob.put("image", new Uint8Array([1]), 60);
    cache.search.put("games", "[]");
    vi.advanceTimersByTime(86_401_000);

    // Nothing to trim, so the sweep never waits on a timer the fake clock would hold back.
    await cache.sweep();
    expect(cache.blob.get("image")).toBeNull();
    expect(cache.search.get("games")).toBeNull();
  });
});
