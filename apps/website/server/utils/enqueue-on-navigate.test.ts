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
  DEFAULT_ENQUEUE_MIN_AGE_DAYS,
  DEFAULT_ENQUEUE_MIN_VOTES,
  enqueueOnNavigate,
  enqueueOnNavigateMinAgeDays,
  enqueueOnNavigateMinVotes,
  resetEnqueueOnNavigateMemory,
  shouldEnqueueOnNavigate,
} from "./enqueue-on-navigate";

const now = new Date("2026-12-04T12:00:00Z");
const known = {
  vote_count: 3879,
  adult: false,
  release_date: "2020-12-23",
  external_ids: { wikidata_id: "Q1" },
};

describe("enqueueOnNavigateMinVotes", () => {
  it("has a separate default for movies and TV shows", () => {
    expect(enqueueOnNavigateMinVotes("movie", {})).toBe(DEFAULT_ENQUEUE_MIN_VOTES.movie);
    expect(enqueueOnNavigateMinVotes("tv", {})).toBe(DEFAULT_ENQUEUE_MIN_VOTES.tv);
  });

  it("falls back to the default for an empty, negative or non-numeric value", () => {
    for (const value of [" ", "lots", "-3"]) {
      expect(enqueueOnNavigateMinVotes("tv", { ENQUEUE_ON_NAVIGATE_MIN_VOTES_TV: value })).toBe(
        DEFAULT_ENQUEUE_MIN_VOTES.tv,
      );
    }
  });

  it("reads a number per type, with either prefix, and 0 lowers the bar to everything", () => {
    const env = {
      ENQUEUE_ON_NAVIGATE_MIN_VOTES_MOVIE: "3500",
      NUXT_ENQUEUE_ON_NAVIGATE_MIN_VOTES_TV: "0",
    };
    expect(enqueueOnNavigateMinVotes("movie", env)).toBe(3500);
    expect(enqueueOnNavigateMinVotes("tv", env)).toBe(0);
  });

  it("turns one type off without touching the other", () => {
    const env = { ENQUEUE_ON_NAVIGATE_MIN_VOTES_TV: "OFF" };
    expect(enqueueOnNavigateMinVotes("tv", env)).toBeNull();
    expect(enqueueOnNavigateMinVotes("movie", env)).toBe(DEFAULT_ENQUEUE_MIN_VOTES.movie);
  });
});

describe("enqueueOnNavigateMinAgeDays", () => {
  it("defaults, and reads a number of days", () => {
    expect(enqueueOnNavigateMinAgeDays({})).toBe(DEFAULT_ENQUEUE_MIN_AGE_DAYS);
    expect(enqueueOnNavigateMinAgeDays({ ENQUEUE_ON_NAVIGATE_MIN_AGE_DAYS: "90" })).toBe(90);
    expect(enqueueOnNavigateMinAgeDays({ ENQUEUE_ON_NAVIGATE_MIN_AGE_DAYS: "0" })).toBe(0);
  });
});

describe("shouldEnqueueOnNavigate", () => {
  const check = (
    media: unknown,
    overrides: { hasProjects?: boolean; minVotes?: number | null } = {},
  ) =>
    shouldEnqueueOnNavigate(
      media,
      "movie",
      overrides.hasProjects ?? false,
      overrides.minVotes === undefined ? 2000 : overrides.minVotes,
      30,
      now,
    );

  it("queues a well-known title with no dubbing data, however old", () => {
    expect(check(known)).toBe(true);
    expect(check({ ...known, vote_count: 2000 })).toBe(true);
    // A classic with low rolling popularity still qualifies: only votes and release count.
    expect(check({ ...known, release_date: "1943-01-15", popularity: 1 })).toBe(true);
  });

  it("skips a title below the vote threshold or without a vote count", () => {
    expect(check({ ...known, vote_count: 1999 })).toBe(false);
    expect(check({ ...known, vote_count: undefined })).toBe(false);
  });

  it("skips a title that is not out yet or came out too recently", () => {
    expect(check({ ...known, vote_count: 9000, release_date: "2026-12-16" })).toBe(false);
    expect(check({ ...known, release_date: "2026-11-20" })).toBe(false);
    expect(check({ ...known, release_date: "2026-11-04" })).toBe(true);
  });

  it("skips a title with no usable release date", () => {
    expect(check({ ...known, release_date: "" })).toBe(false);
    expect(check({ ...known, release_date: undefined })).toBe(false);
    expect(check({ ...known, release_date: "someday" })).toBe(false);
  });

  it("reads the first air date for a TV show", () => {
    const show = { ...known, release_date: undefined, first_air_date: "2019-06-16" };
    expect(shouldEnqueueOnNavigate(show, "tv", false, 500, 30, now)).toBe(true);
    expect(shouldEnqueueOnNavigate(show, "movie", false, 500, 30, now)).toBe(false);
  });

  it("skips titles that already have dubbing data, adult titles and titles without Wikidata", () => {
    expect(check(known, { hasProjects: true })).toBe(false);
    expect(check({ ...known, adult: true })).toBe(false);
    expect(check({ ...known, external_ids: {} })).toBe(false);
    expect(check(null)).toBe(false);
  });

  it("does nothing when queueing is off", () => {
    expect(check(known, { minVotes: null })).toBe(false);
  });
});

describe("enqueueOnNavigate", () => {
  // The helper only hands the event to the (mocked) background scheduler and Discord client.
  const event: H3Event = Object.create(null);
  const target = {
    mediaType: "movie",
    mediaId: 600354,
    media: { ...known, title: "The Father", poster_path: "/p.jpg" },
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
      p_tmdb_id: 600354,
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
