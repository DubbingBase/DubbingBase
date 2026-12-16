import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CacheKv } from "../cache";
import { TMDBClient } from "../api/tmdb";
import { MediaService } from "./media";

const mocks = vi.hoisted(() => ({
  useSupabaseAdmin: vi.fn(),
  store: new Map<string, string>(),
}));

vi.mock("../db/client", () => ({ useSupabaseAdmin: mocks.useSupabaseAdmin }));
// An in-memory stand-in for the SQLite key-value store, which does not exist in tests.
vi.mock("../index", async (importOriginal) => {
  const original = await importOriginal<typeof import("../index")>();
  const { SimpleCache } = await import("../cache");
  const kv: CacheKv = {
    get: async (key) => {
      const raw = mocks.store.get(key);
      return raw === undefined ? null : JSON.parse(raw);
    },
    put: async (key, value) => {
      mocks.store.set(key, value);
    },
  };
  const cache = new SimpleCache(() => kv);
  return { ...original, useCache: () => cache };
});

const ACTOR_ID = 42;

function tmdbTitle(id: number) {
  return {
    id,
    title: `Title ${id}`,
    poster_path: `/poster${id}.jpg`,
    backdrop_path: null,
    release_date: "2010-01-01",
    popularity: 10,
    vote_count: 100,
    credits: {
      cast: [{ id: ACTOR_ID, name: "Original Actor", character: "Hero", profile_path: "/a.jpg" }],
    },
  };
}

function worksFor(contentIds: number[]) {
  return contentIds.map((contentId) => ({
    id: contentId,
    actor_id: ACTOR_ID,
    performance: "Role",
    character_name: null,
    note: null,
    dubbing_projects: { media: { id: contentId, kind: "movie", content_id: contentId } },
  }));
}

function useWorks(voiceActorId: number, contentIds: number[]): void {
  const row = {
    id: voiceActorId,
    firstname: "",
    lastname: "",
    tmdb_id: null,
    profile_picture: null,
    work: worksFor(contentIds),
  };
  const builder = {
    select: () => builder,
    eq: () => builder,
    single: async () => ({ data: row, error: null }),
  };
  mocks.useSupabaseAdmin.mockReturnValue({ from: () => builder });
}

function titleIdOf(input: RequestInfo | URL): number {
  return Number(new URL(String(input)).pathname.split("/")[3]);
}

function loadPage(voiceActorId: number, options: { providerBudgetMs?: number } = {}) {
  return new MediaService(new TMDBClient()).getVoiceActorWithWorkAndMedia(
    voiceActorId,
    undefined,
    options,
  );
}

function storedEntries(): { key: string; fetchedAt: number; titles: string[] }[] {
  return Array.from(mocks.store.entries(), ([key, raw]) => {
    const value: { fetchedAt: number; medias: Record<string, unknown> } = JSON.parse(raw);
    return { key, fetchedAt: value.fetchedAt, titles: Object.keys(value.medias).sort() };
  });
}

describe("voice actor page provider cache", () => {
  beforeEach(() => {
    mocks.store.clear();
    vi.stubGlobal("useRuntimeConfig", () => ({ tmdbApiKey: "test-key" }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("only fetches the new title when a work is added", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      Response.json(tmdbTitle(titleIdOf(input))),
    );
    vi.stubGlobal("fetch", fetchMock);

    useWorks(1, [11, 12, 13]);
    expect((await loadPage(1)).enhancedWorks).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    useWorks(1, [11, 12, 13, 14]);
    const result = await loadPage(1);
    expect(result.enhancedWorks.map((work) => work.media.id).sort()).toEqual([11, 12, 13, 14]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(titleIdOf(fetchMock.mock.calls[3]?.[0] ?? "")).toBe(14);
    expect(result.pending).toBe(false);

    // The same page again is answered from the stored entry.
    await loadPage(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("serves an old entry at once and refreshes it in the background", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      Response.json(tmdbTitle(titleIdOf(input))),
    );
    vi.stubGlobal("fetch", fetchMock);
    useWorks(2, [21, 22]);
    await loadPage(2);

    const [entry] = storedEntries();
    if (!entry) throw new Error("expected a stored entry");
    const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
    mocks.store.set(
      entry.key,
      JSON.stringify({
        fetchedAt: eightDaysAgo,
        medias: JSON.parse(mocks.store.get(entry.key) ?? "{}").medias,
      }),
    );

    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      await gate;
      return Response.json(tmdbTitle(titleIdOf(input)));
    });

    // The provider is blocked, yet the old entry answers without waiting for it.
    const result = await loadPage(2);
    expect(result.enhancedWorks).toHaveLength(2);
    expect(result.pending).toBe(false);

    release();
    await vi.waitFor(() => expect(storedEntries()[0]?.fetchedAt).toBeGreaterThan(eightDaysAgo));
  });

  it("answers with what is ready when the budget runs out, then lets the next call join the job", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const id = titleIdOf(input);
      if (id !== 31) await gate;
      return Response.json(tmdbTitle(id));
    });
    vi.stubGlobal("fetch", fetchMock);
    useWorks(3, [31, 32, 33]);

    const partial = await loadPage(3, { providerBudgetMs: 20 });
    expect(partial.pending).toBe(true);
    expect(partial.enhancedWorks.map((work) => work.media.id)).toEqual([31]);
    expect(storedEntries()).toEqual([]);

    release();
    const complete = await loadPage(3, { providerBudgetMs: 5000 });
    expect(complete.pending).toBe(false);
    expect(complete.enhancedWorks).toHaveLength(3);
    // Joined the running job: no title was requested twice.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(storedEntries()[0]?.titles).toEqual(["movie:31", "movie:32", "movie:33"]);
  });

  it("keeps the titles that worked and retries only the one that failed", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const id = titleIdOf(input);
      return id === 42 ? new Response("{}", { status: 404 }) : Response.json(tmdbTitle(id));
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    useWorks(4, [41, 42, 43]);

    const first = await loadPage(4);
    expect(first.enhancedWorks.map((work) => work.media.id).sort()).toEqual([41, 43]);
    expect(first.pending).toBe(false);
    expect(storedEntries()[0]?.titles).toEqual(["movie:41", "movie:43"]);

    fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
      Response.json(tmdbTitle(titleIdOf(input))),
    );
    fetchMock.mockClear();
    const second = await loadPage(4);
    expect(second.enhancedWorks).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
