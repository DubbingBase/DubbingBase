import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SimpleCache } from "./index";

const state = vi.hoisted(() => ({ sqliteAvailable: true }));
vi.mock("./sqlite-store", () => ({
  getSqliteCache: () => (state.sqliteAvailable ? {} : null),
}));
vi.mock("../index", () => ({ useCache: () => cache }));

import { cachePublicData } from "./public-data";

const stored = new Map<string, { value: string; expiresAt: number }>();
const cache = new SimpleCache(() => ({
  get: async <T>(key: string): Promise<T | null> => {
    const row = stored.get(key);
    return row && row.expiresAt > Date.now() ? JSON.parse(row.value) : null;
  },
  put: async (key, value, { expirationTtl }) => {
    stored.set(key, { value, expiresAt: Date.now() + expirationTtl * 1000 });
  },
}));

describe("TTL cache for public database projections", () => {
  beforeEach(() => {
    stored.clear();
    state.sqliteAvailable = true;
    vi.useFakeTimers();
  });

  afterEach(() => vi.useRealTimers());

  it("reuses equivalent requests after an edit and loads the new value at expiry", async () => {
    const load = vi.fn(async (id: number) => ({ id, credits: 3 }));
    const read = cachePublicData("credits", load);

    await expect(read(7)).resolves.toEqual({ id: 7, credits: 3 });
    load.mockImplementation(async (id) => ({ id, credits: 4 }));
    vi.advanceTimersByTime(3_599_000);
    await expect(read(7)).resolves.toEqual({ id: 7, credits: 3 });
    await expect(read(8)).resolves.toEqual({ id: 8, credits: 4 });

    vi.advanceTimersByTime(1000);
    await expect(read(7)).resolves.toEqual({ id: 7, credits: 4 });
    expect(load.mock.calls).toEqual([[7], [8], [7]]);
    // Each reusable key also keeps a longer-lived stale copy.
    expect(stored.size).toBe(4);
  });

  it("continues calling the source when SQLite is unavailable", async () => {
    state.sqliteAvailable = false;
    const load = vi.fn(async () => [1]);
    const read = cachePublicData("unavailable", load);
    await read();
    await read();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("only stores reusable complete values within the size limit", async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("x".repeat(132_000))
      .mockResolvedValue("ok");
    const read = cachePublicData(
      "bounded",
      load,
      (value) => typeof value === "string" && value !== "",
    );
    await read();
    await read();
    await expect(read()).resolves.toBe("ok");
    await expect(read()).resolves.toBe("ok");
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("serves the last stored value when the source fails after the hour has expired", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const load = vi.fn(async (id: number) => ({ id, credits: 3 }));
    const read = cachePublicData("outage", load);
    await read(7);

    vi.advanceTimersByTime(3_601_000);
    load.mockRejectedValue(new Error("Supabase unreachable"));
    await expect(read(7)).resolves.toEqual({ id: 7, credits: 3 });
    // The fallback does not restart the hour, so the next request retries the source.
    load.mockResolvedValue({ id: 7, credits: 5 });
    await expect(read(7)).resolves.toEqual({ id: 7, credits: 5 });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("still rejects when the source fails and nothing was stored", async () => {
    const read = cachePublicData("cold", async () => {
      throw new Error("Supabase unreachable");
    });
    await expect(read()).rejects.toThrow("Supabase unreachable");
  });

  it("drops the stale copy after three days", async () => {
    const load = vi.fn(async () => ["ok"]);
    const read = cachePublicData("expired", load);
    await read();
    vi.advanceTimersByTime(3 * 24 * 3600 * 1000 + 1000);
    load.mockRejectedValue(new Error("down"));
    await expect(read()).rejects.toThrow("down");
  });
});
