import type { H3Event } from "h3";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, notify, pending } = vi.hoisted(() => {
  const pending: Promise<unknown>[] = [];
  return { rpc: vi.fn(), notify: vi.fn(), pending };
});

vi.mock("./db/client", () => ({ useSupabaseAdmin: () => ({ rpc }) }));
vi.mock("./notifications/discord", () => ({ sendDiscordAdminNotification: notify }));
vi.mock("./background", () => ({
  scheduleBackgroundTask: (_event: unknown, task: () => Promise<void>) => {
    pending.push(task());
  },
}));

import {
  DEFAULT_ENQUEUE_MIN_POPULARITY,
  enqueueOnNavigate,
  enqueueOnNavigateMinPopularity,
  resetEnqueueOnNavigateMemory,
  shouldEnqueueOnNavigate,
} from "./enqueue-on-navigate";

const popular = { popularity: 40, adult: false, external_ids: { wikidata_id: "Q1" } };

describe("enqueueOnNavigateMinPopularity", () => {
  it("has a separate default for movies and TV shows", () => {
    expect(enqueueOnNavigateMinPopularity("movie", {})).toBe(DEFAULT_ENQUEUE_MIN_POPULARITY.movie);
    expect(enqueueOnNavigateMinPopularity("tv", {})).toBe(DEFAULT_ENQUEUE_MIN_POPULARITY.tv);
    expect(DEFAULT_ENQUEUE_MIN_POPULARITY.tv).toBeGreaterThan(DEFAULT_ENQUEUE_MIN_POPULARITY.movie);
  });

  it("falls back to the default for an empty, negative or non-numeric value", () => {
    for (const value of [" ", "lots", "-3"]) {
      expect(
        enqueueOnNavigateMinPopularity("tv", { ENQUEUE_ON_NAVIGATE_MIN_POPULARITY_TV: value }),
      ).toBe(DEFAULT_ENQUEUE_MIN_POPULARITY.tv);
    }
  });

  it("reads a number per type, with either prefix, and 0 lowers the bar to everything", () => {
    const env = {
      ENQUEUE_ON_NAVIGATE_MIN_POPULARITY_MOVIE: "35.5",
      NUXT_ENQUEUE_ON_NAVIGATE_MIN_POPULARITY_TV: "0",
    };
    expect(enqueueOnNavigateMinPopularity("movie", env)).toBe(35.5);
    expect(enqueueOnNavigateMinPopularity("tv", env)).toBe(0);
  });

  it("turns one type off without touching the other", () => {
    const env = { ENQUEUE_ON_NAVIGATE_MIN_POPULARITY_TV: "OFF" };
    expect(enqueueOnNavigateMinPopularity("tv", env)).toBeNull();
    expect(enqueueOnNavigateMinPopularity("movie", env)).toBe(DEFAULT_ENQUEUE_MIN_POPULARITY.movie);
  });
});

describe("shouldEnqueueOnNavigate", () => {
  it("queues a popular title with no dubbing data", () => {
    expect(shouldEnqueueOnNavigate(popular, false, 20)).toBe(true);
    expect(shouldEnqueueOnNavigate({ ...popular, popularity: 20 }, false, 20)).toBe(true);
  });

  it("skips a title below the threshold or without a popularity", () => {
    expect(shouldEnqueueOnNavigate({ ...popular, popularity: 19.9 }, false, 20)).toBe(false);
    expect(shouldEnqueueOnNavigate({ ...popular, popularity: undefined }, false, 20)).toBe(false);
  });

  it("skips titles that already have dubbing data, adult titles and titles without Wikidata", () => {
    expect(shouldEnqueueOnNavigate(popular, true, 20)).toBe(false);
    expect(shouldEnqueueOnNavigate({ ...popular, adult: true }, false, 20)).toBe(false);
    expect(shouldEnqueueOnNavigate({ ...popular, external_ids: {} }, false, 20)).toBe(false);
    expect(shouldEnqueueOnNavigate(null, false, 20)).toBe(false);
  });

  it("does nothing when queueing is off", () => {
    expect(shouldEnqueueOnNavigate(popular, false, null)).toBe(false);
  });
});

describe("enqueueOnNavigate", () => {
  // The helper only hands the event to the (mocked) background scheduler and Discord client.
  const event: H3Event = Object.create(null);
  const target = {
    mediaType: "movie",
    mediaId: 603,
    media: { ...popular, title: "The Matrix", poster_path: "/p.jpg" },
    hasDubbingProjects: false,
  } as const;

  async function visit(overrides: Partial<typeof target> = {}) {
    enqueueOnNavigate(event, { ...target, ...overrides });
    await Promise.all(pending.splice(0));
  }

  beforeEach(() => {
    rpc.mockReset();
    notify.mockReset();
    resetEnqueueOnNavigateMemory();
    delete process.env.DISABLE_SCHEDULED_TASKS;
  });

  it("queues the title once with the cooldown and announces it", async () => {
    rpc.mockResolvedValue({ data: 42, error: null });
    await visit();
    expect(rpc).toHaveBeenCalledWith("enqueue_media_fetch_on_navigate", {
      p_media_type: "movie",
      p_tmdb_id: 603,
      p_cooldown: "30 days",
    });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("asks the database once per hour however often the page is opened", async () => {
    rpc.mockResolvedValue({ data: 42, error: null });
    await visit();
    await visit();
    await visit();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("does not announce a title that was scanned within the cooldown, and stops asking", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await visit();
    await visit();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it("stops asking once the title is known to be in the queue", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { message: "Item is already in the wiki_scan queue" },
    });
    await visit();
    await visit();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it("tries again on the next visit after an unexpected error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    await visit();
    await visit();
    expect(rpc).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it("never queues a title that already has data, or on a deployment without the crons", async () => {
    rpc.mockResolvedValue({ data: 42, error: null });
    await visit({ hasDubbingProjects: true });
    process.env.DISABLE_SCHEDULED_TASKS = "true";
    await visit();
    expect(rpc).not.toHaveBeenCalled();
  });
});
