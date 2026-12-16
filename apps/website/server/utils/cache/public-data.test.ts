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
    expect(stored.size).toBe(2);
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
});
