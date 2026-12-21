import { describe, expect, it } from "vitest";
import type { QueueItem } from "~/utils/queue-item";
import {
  activeHealth,
  ageMs,
  describeArchiveOutcome,
  errorCauseKey,
  formatAge,
  groupFailures,
  isPrioritizable,
  isRetrying,
  sortQueueItems,
  stageSnapshot,
  STALE_PENDING_MS,
  titleKind,
  tmdbUrl,
  wikipediaUrl,
} from "./queue-insights";

function item(overrides: Partial<QueueItem>): QueueItem {
  return {
    id: 1,
    queue_name: "wiki_scan",
    tmdb_id: 10,
    media_type: "movie",
    language: null,
    wikipedia_language: "fr",
    dubbing_language: null,
    season_number: null,
    episode_number: null,
    status: "pending",
    error_message: null,
    created_at: "2026-12-18T10:00:00.000Z",
    read_ct: 0,
    is_manual: false,
    requested_by: null,
    archive_reason: null,
    archive_details: null,
    detected_regions: null,
    candidate_sections: null,
    ...overrides,
  };
}

describe("errorCauseKey", () => {
  it("shares one key between messages that differ only by url, id and title", () => {
    const a = errorCauseKey(
      'No "fr" Wikipedia sitelink found on Wikidata (https://www.wikidata.org/wiki/Q1) for "Sunday"',
    );
    const b = errorCauseKey(
      'No "fr" Wikipedia sitelink found on Wikidata (https://www.wikidata.org/wiki/Q99) for "Other"',
    );
    expect(a).toBe(b);
  });

  it("keeps different causes apart", () => {
    expect(errorCauseKey("TMDB API error: 404 Not Found")).not.toBe(
      errorCauseKey("TMDB API error: 500 Server Error"),
    );
  });
});

describe("groupFailures", () => {
  it("groups by cause, most frequent first, and lists the stages involved", () => {
    const groups = groupFailures([
      item({ id: 1, queue_name: "wiki_scan", error_message: "TMDB API error: 404 Not Found" }),
      item({ id: 2, queue_name: "wiki_check", error_message: "boom" }),
      item({ id: 3, queue_name: "wiki_check", error_message: "TMDB API error: 404 Not Found" }),
      item({ id: 4, error_message: null }),
    ]);
    expect(groups.map((group) => [group.sample, group.count])).toEqual([
      ["TMDB API error: 404 Not Found", 2],
      ["boom", 1],
    ]);
    expect(groups[0]?.stages).toEqual(["wiki_scan", "wiki_check"]);
  });
});

describe("stageSnapshot", () => {
  it("reads the counters of one queue and computes its failure rate", () => {
    const snapshot = stageSnapshot(
      { wiki_check: { pending: 2, processing: 1, completed: 90, error: 10 } },
      "wiki_check",
    );
    expect(snapshot).toMatchObject({ pending: 2, processing: 1, completed: 90, failed: 10 });
    expect(snapshot.failureRate).toBeCloseTo(0.1);
  });

  it("has no failure rate before anything finished", () => {
    expect(stageSnapshot(null, "wiki_scan")).toMatchObject({ pending: 0, failureRate: null });
  });
});

describe("age", () => {
  it("never goes negative and tolerates bad dates", () => {
    expect(ageMs("2999-01-01T00:00:00Z", Date.now())).toBe(0);
    expect(ageMs("nope", Date.now())).toBe(0);
  });

  it("picks the unit a person reads", () => {
    expect(formatAge(10_000)).toEqual({ unit: "now", value: 0 });
    expect(formatAge(5 * 60_000)).toEqual({ unit: "minutes", value: 5 });
    expect(formatAge(5 * 3_600_000)).toEqual({ unit: "hours", value: 5 });
    expect(formatAge(72 * 3_600_000)).toEqual({ unit: "days", value: 3 });
  });
});

describe("activeHealth", () => {
  it("finds the oldest pending request, stale ones, running ones and manual ones", () => {
    const now = Date.parse("2026-12-20T10:00:00.000Z");
    const health = activeHealth(
      [
        item({ id: 1, created_at: "2026-12-18T10:00:00.000Z" }),
        item({ id: 2, created_at: "2026-12-20T09:00:00.000Z", is_manual: true }),
        item({ id: 3, status: "processing", created_at: "2026-12-01T00:00:00.000Z" }),
      ],
      now,
    );
    expect(health.oldestPendingMs).toBe(48 * 3_600_000);
    expect(health.stalePending).toBe(1);
    expect(health.processing).toBe(1);
    expect(health.manualPending).toBe(1);
    expect(STALE_PENDING_MS).toBe(24 * 3_600_000);
  });

  it("has no oldest request when nothing waits", () => {
    expect(activeHealth([], Date.now()).oldestPendingMs).toBeNull();
  });
});

describe("archive outcomes", () => {
  it("flags the outcomes that wait for a person", () => {
    expect(describeArchiveOutcome("ambiguous_region")?.needsDecision).toBe(true);
    expect(describeArchiveOutcome("extraction_enqueued")?.needsDecision).toBe(false);
  });

  it("does not invent a meaning for an unknown reason", () => {
    expect(describeArchiveOutcome("something_new")).toBeNull();
    expect(describeArchiveOutcome(null)).toBeNull();
  });
});

describe("links", () => {
  it("sends seasons and episodes to the show", () => {
    expect(tmdbUrl({ media_type: "episode", tmdb_id: 5 })).toBe("https://www.themoviedb.org/tv/5");
    expect(tmdbUrl({ media_type: "video_game", tmdb_id: 5 })).toBeNull();
  });

  it("builds the Wikipedia redirect from the right Wikidata property", () => {
    expect(wikipediaUrl({ media_type: "movie", tmdb_id: 2, wikipedia_language: "fr" })).toBe(
      "https://hub.toolforge.org/P4947:2?lang=fr",
    );
    expect(wikipediaUrl({ media_type: "tv", tmdb_id: 2, wikipedia_language: null })).toBe(
      "https://hub.toolforge.org/P4983:2?lang=fr",
    );
  });

  it("only looks up titles TMDB can give", () => {
    expect(titleKind("season")).toBe("tv");
    expect(titleKind("podcast")).toBeNull();
  });
});

describe("isPrioritizable", () => {
  it("only offers a waiting, ordinary request in a queue that is drained", () => {
    expect(isPrioritizable(item({}))).toBe(true);
    expect(isPrioritizable(item({ is_manual: true }))).toBe(false);
    expect(isPrioritizable(item({ status: "processing" }))).toBe(false);
    expect(isPrioritizable(item({ status: "failed" }))).toBe(false);
    expect(isPrioritizable(item({ queue_name: "wiki_check" }))).toBe(false);
  });
});

describe("isRetrying", () => {
  it("treats a hidden message that was already read as waiting for its next try", () => {
    expect(isRetrying(item({ status: "processing", read_ct: 5 }))).toBe(true);
    expect(isRetrying(item({ status: "processing", read_ct: 1 }))).toBe(false);
    expect(isRetrying(item({ status: "pending", read_ct: 5 }))).toBe(false);
  });
});

describe("sortQueueItems", () => {
  const items = [
    item({ id: 1, created_at: "2026-12-18T08:00:00.000Z" }),
    item({ id: 2, created_at: "2026-12-18T10:00:00.000Z" }),
    item({ id: 3, created_at: "2026-12-18T09:00:00.000Z", is_manual: true }),
    item({ id: 4, created_at: "2026-12-18T11:00:00.000Z", status: "processing" }),
  ];

  it("sorts by date alone", () => {
    expect(sortQueueItems(items, "oldest", false).map((entry) => entry.id)).toEqual([1, 3, 2, 4]);
    expect(sortQueueItems(items, "newest", false).map((entry) => entry.id)).toEqual([4, 2, 3, 1]);
  });

  it("puts running and priority requests first when pinned, like the workers do", () => {
    expect(sortQueueItems(items, "oldest", true).map((entry) => entry.id)).toEqual([4, 3, 1, 2]);
    expect(sortQueueItems(items, "newest", true).map((entry) => entry.id)).toEqual([4, 3, 2, 1]);
  });

  it("does not change its input", () => {
    const copy = [...items];
    sortQueueItems(items, "oldest", true);
    expect(items).toEqual(copy);
  });
});
