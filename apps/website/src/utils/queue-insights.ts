import { isRecord, readProperty } from "@app/shared-logic";
import type { AppChipTone } from "~/components/AppChip.vue";
import type { QueueItem } from "~/utils/queue-item";

/**
 * Every queue that may hold a request. `wiki_discovery` and `wiki_check` were merged into
 * `wiki_scan`: they only remain as history.
 */
export const QUEUE_STAGES = ["wiki_discovery", "wiki_scan", "wiki_check", "wiki_extract"] as const;
export type QueueStage = (typeof QUEUE_STAGES)[number];

/** The queues the dispatcher drains, in the order a request travels through them. */
export const ACTIVE_STAGES = ["wiki_scan", "wiki_extract"] as const;

export function isQueueStage(value: unknown): value is QueueStage {
  return QUEUE_STAGES.some((stage) => stage === value);
}

/** Outcomes the scanner records when it archives a request (`archive_reason`). */
export type ArchiveOutcome =
  | "extraction_enqueued"
  | "no_candidate_sections"
  | "no_dubbing_evidence"
  | "no_regional_evidence"
  | "ambiguous_region"
  | "target_conflict"
  | "adult_content_excluded";

const ARCHIVE_OUTCOMES: Record<ArchiveOutcome, { tone: AppChipTone; needsDecision: boolean }> = {
  extraction_enqueued: { tone: "success", needsDecision: false },
  no_candidate_sections: { tone: "neutral", needsDecision: false },
  adult_content_excluded: { tone: "neutral", needsDecision: false },
  no_dubbing_evidence: { tone: "warning", needsDecision: true },
  no_regional_evidence: { tone: "warning", needsDecision: true },
  ambiguous_region: { tone: "warning", needsDecision: true },
  target_conflict: { tone: "warning", needsDecision: true },
};

export function isArchiveOutcome(value: unknown): value is ArchiveOutcome {
  return typeof value === "string" && Object.hasOwn(ARCHIVE_OUTCOMES, value);
}

/** How an archive outcome should be presented, or null for a reason this page does not know. */
export function describeArchiveOutcome(
  reason: string | null | undefined,
): { outcome: ArchiveOutcome; tone: AppChipTone; needsDecision: boolean } | null {
  if (!isArchiveOutcome(reason)) return null;
  return { outcome: reason, ...ARCHIVE_OUTCOMES[reason] };
}

/**
 * Collapses the parts of an error message that change from one item to the next (urls, ids, quoted
 * titles, numbers) so identical causes share one key.
 */
export function errorCauseKey(message: string): string {
  return message
    .replace(/https?:\/\/\S+/gi, "<url>")
    .replace(/"[^"]*"/g, '"…"')
    .replace(/\bQ\d+\b/g, "Q…")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

export interface FailureGroup {
  key: string;
  /** First message seen, with its real urls and titles. */
  sample: string;
  count: number;
  stages: QueueStage[];
  items: QueueItem[];
}

/** Failed items grouped by cause, the most frequent cause first. */
export function groupFailures(items: readonly QueueItem[]): FailureGroup[] {
  const groups = new Map<string, FailureGroup>();
  for (const item of items) {
    if (!item.error_message) continue;
    const key = errorCauseKey(item.error_message);
    const group = groups.get(key) ?? {
      key,
      sample: item.error_message,
      count: 0,
      stages: [],
      items: [],
    };
    group.count += 1;
    group.items.push(item);
    if (isQueueStage(item.queue_name) && !group.stages.includes(item.queue_name)) {
      group.stages.push(item.queue_name);
    }
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

export interface StageSnapshot {
  stage: QueueStage;
  pending: number;
  processing: number;
  completed: number;
  failed: number;
  /** Share of finished requests that failed, or null when none has finished. */
  failureRate: number | null;
}

function counter(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** One queue's counters from the `get_media_queue_stats` payload. */
export function stageSnapshot(
  stats: Record<string, unknown> | null,
  stage: QueueStage,
): StageSnapshot {
  const raw = stats?.[stage];
  const read = (field: string): number => (isRecord(raw) ? counter(readProperty(raw, field)) : 0);
  const completed = read("completed");
  const failed = read("error");
  const finished = completed + failed;
  return {
    stage,
    pending: read("pending"),
    processing: read("processing"),
    completed,
    failed,
    failureRate: finished > 0 ? failed / finished : null,
  };
}

/** Age in whole milliseconds, never negative. */
export function ageMs(createdAt: string, now: number): number {
  const created = Date.parse(createdAt);
  return Number.isNaN(created) ? 0 : Math.max(0, now - created);
}

export type AgeUnit = "now" | "minutes" | "hours" | "days";

/** An age reduced to the unit a person reads it in. */
export function formatAge(milliseconds: number): { unit: AgeUnit; value: number } {
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return { unit: "now", value: 0 };
  if (minutes < 60) return { unit: "minutes", value: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return { unit: "hours", value: hours };
  return { unit: "days", value: Math.floor(hours / 24) };
}

/** A pending request this old has been waiting too long for a person to ignore it. */
/** Attempts after which the worker archives a request that keeps failing (see process-media-queue). */
export const MAX_QUEUE_ATTEMPTS = 10;

/**
 * pgmq reports "processing" for any message hidden by its visibility timeout, which also covers a
 * request waiting for its next automatic try. After the first read that is what it almost always is.
 */
export function isRetrying(item: { status: string; read_ct: number }): boolean {
  return item.status === "processing" && item.read_ct > 1;
}

export const STALE_PENDING_MS = 24 * 60 * 60 * 1000;

export interface QueueHealth {
  oldestPendingMs: number | null;
  stalePending: number;
  processing: number;
  manualPending: number;
}

/** Waiting-time facts from the active items. */
export function activeHealth(items: readonly QueueItem[], now: number): QueueHealth {
  let oldest: number | null = null;
  let stale = 0;
  let processing = 0;
  let manual = 0;
  for (const item of items) {
    if (item.status === "processing") {
      processing += 1;
      continue;
    }
    if (item.status !== "pending") continue;
    const age = ageMs(item.created_at, now);
    oldest = oldest === null ? age : Math.max(oldest, age);
    if (age >= STALE_PENDING_MS) stale += 1;
    if (item.is_manual) manual += 1;
  }
  return { oldestPendingMs: oldest, stalePending: stale, processing, manualPending: manual };
}

/** The page of the work on TMDB (seasons and episodes live under the show). */
export function tmdbUrl(item: Pick<QueueItem, "media_type" | "tmdb_id">): string | null {
  if (item.media_type === "movie") return `https://www.themoviedb.org/movie/${item.tmdb_id}`;
  if (item.media_type === "tv" || item.media_type === "season" || item.media_type === "episode") {
    return `https://www.themoviedb.org/tv/${item.tmdb_id}`;
  }
  return null;
}

/** Wikipedia page of a TMDB work, resolved through Wikidata. */
export function wikipediaUrl(
  item: Pick<QueueItem, "media_type" | "tmdb_id" | "wikipedia_language">,
): string | null {
  const property =
    item.media_type === "movie"
      ? "P4947"
      : item.media_type === "tv" || item.media_type === "season" || item.media_type === "episode"
        ? "P4983"
        : null;
  if (!property) return null;
  return `https://hub.toolforge.org/${property}:${item.tmdb_id}?lang=${item.wikipedia_language || "fr"}`;
}

/** The kind the title lookup understands, or null when the work has no TMDB title. */
export function titleKind(mediaType: string): "movie" | "tv" | null {
  if (mediaType === "movie") return "movie";
  if (mediaType === "tv" || mediaType === "season" || mediaType === "episode") return "tv";
  return null;
}

/** A request an admin can still move ahead: waiting in a drained queue and not already a priority. */
export function isPrioritizable(
  item: Pick<QueueItem, "queue_name" | "status" | "is_manual">,
): boolean {
  return (
    item.status === "pending" &&
    !item.is_manual &&
    ACTIVE_STAGES.some((stage) => stage === item.queue_name)
  );
}

export type SortOrder = "newest" | "oldest";

/** Where an item stands in the order a worker takes them: priority first, then the rest. */
function workerRank(item: Pick<QueueItem, "status" | "is_manual">): number {
  if (item.status === "processing") return 0;
  if (item.status === "pending") return item.is_manual ? 1 : 2;
  return 3;
}

/**
 * Sorts by creation date. With `pinWaiting`, running requests come first and priority ones next,
 * which is the order the workers actually take them in.
 */
export function sortQueueItems(
  items: readonly QueueItem[],
  order: SortOrder,
  pinWaiting: boolean,
): QueueItem[] {
  const direction = order === "oldest" ? 1 : -1;
  return [...items].sort((a, b) => {
    if (pinWaiting) {
      const rank = workerRank(a) - workerRank(b);
      if (rank !== 0) return rank;
    }
    return direction * (Date.parse(a.created_at) - Date.parse(b.created_at));
  });
}
