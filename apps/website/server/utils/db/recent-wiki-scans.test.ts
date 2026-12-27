import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SimpleCache } from "../cache";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("./client", () => ({ useSupabaseOptionalAdmin: () => ({ rpc: mocks.rpc }) }));
// No KV binding in tests: SimpleCache then simply runs the fetcher.
const cache = new SimpleCache(() => null);
vi.mock("../index", () => ({ useCache: () => cache }));

import { resetRecentWikiScansMemory, wasScannedWithin } from "./recent-wiki-scans";

const DAY_MS = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-27T12:00:00Z");
const tenDaysAgo = now.getTime() / 1000 - (10 * DAY_MS) / 1000;

describe("wasScannedWithin", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.rpc.mockReset();
    mocks.rpc.mockResolvedValue({ data: { "movie:550": tenDaysAgo }, error: null });
    resetRecentWikiScansMemory();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("applies the window of the caller to the last scan", async () => {
    expect(await wasScannedWithin("movie", 550, 30 * DAY_MS)).toBe(true);
    expect(await wasScannedWithin("movie", 550, 3 * DAY_MS)).toBe(false);
    expect(await wasScannedWithin("tv", 550, 30 * DAY_MS)).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("reports nothing as scanned when the snapshot fails, without retrying at once", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await wasScannedWithin("movie", 550, 30 * DAY_MS)).toBe(false);
    expect(await wasScannedWithin("movie", 550, 30 * DAY_MS)).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});
