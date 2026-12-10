import { describe, expect, it, vi } from "vitest";
import { edgeCache } from "./edge";
import { createEdgeCachingFetch, PROVIDER_CACHE_HEADER } from "./edge-fetch";
import { SqliteCache } from "./sqlite-store";

function setup() {
  const cache = new SqliteCache(
    new (process.getBuiltinModule("node:sqlite").DatabaseSync)(":memory:"),
  );
  const base = vi.fn(
    async () => new Response('{"ok":true}', { headers: { "Content-Type": "application/json" } }),
  );
  return { base, fetch: createEdgeCachingFetch(base, cache.http) };
}

describe("createEdgeCachingFetch", () => {
  it("serves a repeated cached GET from the store", async () => {
    const { base, fetch } = setup();
    const init = { headers: { "Accept-Language": "fr-FR" }, ...edgeCache(3600) };

    const first = await fetch("https://api.example/x", init);
    const second = await fetch("https://api.example/x", init);

    expect(await first.json()).toEqual({ ok: true });
    expect(await second.json()).toEqual({ ok: true });
    expect(second.headers.get(PROVIDER_CACHE_HEADER)).toBe("HIT");
    expect(base).toHaveBeenCalledTimes(1);
  });

  it("keeps languages apart and passes through requests that did not opt in", async () => {
    const { base, fetch } = setup();
    await fetch("https://api.example/x", {
      headers: { "Accept-Language": "fr" },
      ...edgeCache(60),
    });
    await fetch("https://api.example/x", {
      headers: { "Accept-Language": "en" },
      ...edgeCache(60),
    });
    await fetch("https://api.example/y");
    await fetch("https://api.example/y");
    expect(base).toHaveBeenCalledTimes(4);
  });

  it("reads the language from a Request input and skips oversized bodies", async () => {
    const { base, fetch } = setup();
    const french = new Request("https://api.example/r", { headers: { "Accept-Language": "fr" } });
    const english = new Request("https://api.example/r", { headers: { "Accept-Language": "en" } });
    await fetch(french, edgeCache(60));
    await fetch(english, edgeCache(60));
    expect(base).toHaveBeenCalledTimes(2);

    base.mockImplementation(
      async () =>
        new Response("é".repeat(600_000), { headers: { "Content-Type": "application/json" } }),
    );
    await fetch("https://api.example/big", edgeCache(60));
    await fetch("https://api.example/big", edgeCache(60));
    expect(base).toHaveBeenCalledTimes(4);
  });

  it("does not store failed answers", async () => {
    const { base, fetch } = setup();
    base.mockImplementation(async () => new Response("no", { status: 503 }));
    await fetch("https://api.example/z", edgeCache(60));
    await fetch("https://api.example/z", edgeCache(60));
    expect(base).toHaveBeenCalledTimes(2);
  });
});
