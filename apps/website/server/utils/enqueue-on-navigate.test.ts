import type { H3Event } from "h3";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, notify, resolveCandidate, pending } = vi.hoisted(() => {
  const pending: Promise<unknown>[] = [];
  return { rpc: vi.fn(), notify: vi.fn(), resolveCandidate: vi.fn(), pending };
});

vi.mock("./db/client", () => ({ useSupabaseAdmin: () => ({ rpc }) }));
vi.mock("./index", () => ({ useWikipediaCache: () => ({}) }));
vi.mock("./navigate-candidate", () => ({ resolveNavigateCandidate: resolveCandidate }));
vi.mock("./notifications/discord", () => ({ sendDiscordAdminNotification: notify }));
vi.mock("./background", () => ({
  scheduleBackgroundTask: (_event: unknown, task: () => Promise<void>) => {
    pending.push(task());
  },
}));

import {
  enqueueOnNavigate,
  navigateCooldown,
  resetEnqueueOnNavigateMemory,
  shouldEnqueueOnNavigate,
} from "./enqueue-on-navigate";

const now = new Date("2026-12-04T12:00:00Z");
const known = {
  vote_count: 3879,
  adult: false,
  status: "Released",
  video: false,
  runtime: 97,
  type: "Scripted",
  release_date: "2020-12-23",
  external_ids: { wikidata_id: "Q1" },
};

describe("shouldEnqueueOnNavigate", () => {
  const movie = (media: unknown, hasProjects = false) =>
    shouldEnqueueOnNavigate(media, "movie", hasProjects, now);

  it("queues a well-known title with no dubbing data, however old", () => {
    expect(movie(known)).toBe(true);
    // A classic with low rolling popularity still qualifies: only votes and release count.
    expect(movie({ ...known, release_date: "1943-01-15", popularity: 1 })).toBe(true);
  });

  it("uses a lower vote bar for TV shows than for movies", () => {
    expect(movie({ ...known, vote_count: 500 })).toBe(true);
    expect(movie({ ...known, vote_count: 499 })).toBe(false);
    const show = { ...known, release_date: undefined, first_air_date: "2019-06-16" };
    expect(shouldEnqueueOnNavigate({ ...show, vote_count: 100 }, "tv", false, now)).toBe(true);
    expect(shouldEnqueueOnNavigate({ ...show, vote_count: 99 }, "tv", false, now)).toBe(false);
    // 100 votes is enough for a show but not for a movie.
    expect(movie({ ...known, vote_count: 100 })).toBe(false);
  });

  it("skips a title without a vote count", () => {
    expect(movie({ ...known, vote_count: undefined })).toBe(false);
  });

  it("skips a title that is not out yet or came out less than a week ago", () => {
    expect(movie({ ...known, vote_count: 9000, release_date: "2026-12-16" })).toBe(false);
    expect(movie({ ...known, release_date: "2026-11-30" })).toBe(false);
    expect(movie({ ...known, release_date: "2026-11-27" })).toBe(true);
  });

  it("skips a title with no usable release date", () => {
    expect(movie({ ...known, release_date: "" })).toBe(false);
    expect(movie({ ...known, release_date: undefined })).toBe(false);
    expect(movie({ ...known, release_date: "someday" })).toBe(false);
  });

  it("reads the first air date for a TV show, not the release date", () => {
    const show = {
      ...known,
      vote_count: 500,
      release_date: undefined,
      first_air_date: "2019-06-16",
    };
    expect(shouldEnqueueOnNavigate(show, "tv", false, now)).toBe(true);
    expect(shouldEnqueueOnNavigate(show, "movie", false, now)).toBe(false);
  });

  it("skips shorts, extras and movies that are not released", () => {
    expect(movie({ ...known, runtime: 39 })).toBe(false);
    expect(movie({ ...known, runtime: 40 })).toBe(true);
    expect(movie({ ...known, runtime: undefined })).toBe(false);
    expect(movie({ ...known, video: true })).toBe(false);
    expect(movie({ ...known, status: "Post Production" })).toBe(false);
    expect(movie({ ...known, status: undefined })).toBe(false);
  });

  it("skips news, talk, reality and video shows but not scripted, mini or documentary ones", () => {
    const show = (type: string | undefined) => ({
      ...known,
      release_date: undefined,
      first_air_date: "2019-06-16",
      vote_count: 500,
      type,
    });
    for (const type of ["News", "Talk Show", "Reality", "Video", undefined]) {
      expect(shouldEnqueueOnNavigate(show(type), "tv", false, now)).toBe(false);
    }
    for (const type of ["Scripted", "Miniseries", "Documentary"]) {
      expect(shouldEnqueueOnNavigate(show(type), "tv", false, now)).toBe(true);
    }
  });

  it("skips titles that already have dubbing data, adult titles and titles without Wikidata", () => {
    expect(movie(known, true)).toBe(false);
    expect(movie({ ...known, adult: true })).toBe(false);
    expect(movie({ ...known, external_ids: {} })).toBe(false);
    expect(movie(null)).toBe(false);
  });
});

describe("video games", () => {
  const game = {
    id: 119133,
    name: "Hades II",
    rating_count: 182,
    game_type: 0,
    // 2025-05-06, as IGDB gives it: Unix seconds.
    first_release_date: Date.UTC(2025, 4, 6) / 1000,
  };
  const check = (media: unknown, hasProjects = false) =>
    shouldEnqueueOnNavigate(media, "video_game", hasProjects, now);

  it("queues a rated main game with no dubbing data", () => {
    expect(check(game)).toBe(true);
    expect(check({ ...game, rating_count: 50 })).toBe(true);
    // Remakes and remasters count, and old games qualify too.
    expect(check({ ...game, game_type: 8, first_release_date: 0 + 86400 * 365 })).toBe(true);
    expect(check({ ...game, game_type: 9 })).toBe(true);
  });

  it("skips a game with too few ratings or none", () => {
    expect(check({ ...game, rating_count: 49 })).toBe(false);
    expect(check({ ...game, rating_count: undefined })).toBe(false);
  });

  it("skips DLC, bundles and ports", () => {
    for (const gameType of [1, 2, 3, 4, 11])
      expect(check({ ...game, game_type: gameType })).toBe(false);
    expect(check({ ...game, game_type: undefined })).toBe(false);
  });

  it("skips a game that is not out yet or came out less than a week ago", () => {
    const unix = (date: string) => Date.parse(date) / 1000;
    expect(check({ ...game, first_release_date: unix("2026-12-16") })).toBe(false);
    expect(check({ ...game, first_release_date: unix("2026-11-30") })).toBe(false);
    expect(check({ ...game, first_release_date: unix("2026-11-27") })).toBe(true);
    expect(check({ ...game, first_release_date: undefined })).toBe(false);
  });

  it("skips erotic games", () => {
    expect(check({ ...game, themes: [{ id: 1 }, { id: 42 }] })).toBe(false);
    expect(check({ ...game, themes: [{ id: 1 }, { id: 17 }] })).toBe(true);
  });

  it("skips a game that already has dubbing data", () => {
    expect(check(game, true)).toBe(false);
  });

  it("uses the short cooldown for a fresh release", () => {
    expect(
      navigateCooldown({ first_release_date: Date.parse("2026-11-20") / 1000 }, "video_game", now),
    ).toBe("3 days");
    expect(navigateCooldown(game, "video_game", now)).toBe("30 days");
  });
});

describe("navigateCooldown", () => {
  it("retries a fresh release every few days and an older title monthly", () => {
    expect(navigateCooldown({ release_date: "2026-11-20" }, "movie", now)).toBe("3 days");
    expect(navigateCooldown({ release_date: "2026-10-06" }, "movie", now)).toBe("3 days");
    expect(navigateCooldown({ release_date: "2026-10-04" }, "movie", now)).toBe("30 days");
    expect(navigateCooldown({ release_date: "1943-01-15" }, "movie", now)).toBe("30 days");
    expect(navigateCooldown({ first_air_date: "2026-11-20" }, "tv", now)).toBe("3 days");
    expect(navigateCooldown({}, "movie", now)).toBe("30 days");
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
    resolveCandidate.mockReset();
    resolveCandidate.mockResolvedValue({
      wikiId: "Q1",
      title: "The Father",
      posterPath: "/p.jpg",
    });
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
      p_wiki_id: "Q1",
      p_title: "The Father",
      p_poster_path: "/p.jpg",
    });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("queues a game with its IGDB id and announces it with its cover", async () => {
    rpc.mockResolvedValue({ data: 42, error: null });
    await visit({
      mediaType: "video_game",
      mediaId: 119133,
      media: {
        name: "Hades II",
        rating_count: 182,
        game_type: 0,
        first_release_date: Date.UTC(2025, 4, 6) / 1000,
        cover: { image_id: "co9abc" },
      },
    });
    expect(rpc).toHaveBeenCalledWith("enqueue_media_fetch_on_navigate", {
      p_media_type: "video_game",
      p_tmdb_id: 119133,
      p_cooldown: "30 days",
      p_wiki_id: "Q1",
      p_title: "The Father",
      p_poster_path: "/p.jpg",
    });
    expect(notify).toHaveBeenCalledWith(
      "Media Enqueued (Auto)",
      expect.stringContaining("video game **Hades II** (IGDB: 119133)"),
      expect.objectContaining({
        url: "/game/119133",
        imageUrl: "https://images.igdb.com/igdb/image/upload/t_cover_big/co9abc.jpg",
      }),
    );
  });

  it("passes the short cooldown for a fresh release", async () => {
    rpc.mockResolvedValue({ data: 42, error: null });
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await visit({ media: { ...target.media, release_date: tenDaysAgo } });
    expect(rpc).toHaveBeenCalledWith(
      "enqueue_media_fetch_on_navigate",
      expect.objectContaining({ p_cooldown: "3 days" }),
    );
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

  it("pauses five minutes after an unexpected database error, then tries again", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
      await visit();
      await visit();
      expect(rpc).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(6 * 60 * 1000);
      await visit();
      expect(rpc).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      log.mockRestore();
    }
  });

  it("queues nothing, and stops checking, for a title with no Wikidata item or Wikipedia article", async () => {
    resolveCandidate.mockResolvedValue(null);
    await visit();
    await visit();
    expect(resolveCandidate).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("pauses five minutes after Wikidata fails, then checks again", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      resolveCandidate.mockRejectedValue(new Error("Wikidata 429"));
      await visit();
      await visit();
      expect(resolveCandidate).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(6 * 60 * 1000);
      await visit();
      expect(resolveCandidate).toHaveBeenCalledTimes(2);
      expect(rpc).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      log.mockRestore();
    }
  });

  it("never queues a title that already has data, or on a deployment without the crons", async () => {
    rpc.mockResolvedValue({ data: 42, error: null });
    await visit({ hasDubbingProjects: true });
    process.env.DISABLE_SCHEDULED_TASKS = "true";
    await visit();
    expect(rpc).not.toHaveBeenCalled();
  });
});
