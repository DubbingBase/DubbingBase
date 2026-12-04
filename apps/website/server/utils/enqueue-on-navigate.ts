import type { H3Event } from "h3";
import { readProperty, readPath } from "@app/shared-logic";
import { scheduleBackgroundTask } from "./background";
import { useSupabaseAdmin } from "./db/client";
import { sendDiscordAdminNotification } from "./notifications/discord";
import { scheduledTasksDisabled } from "./scheduled-tasks";

/**
 * Lazy discovery: opening a well-known title that has no dubbing data yet queues it for the
 * Wikipedia dubbing discovery, so its cast shows up without an admin adding it by hand.
 *
 * Each queued title costs a Wikipedia read and LLM calls, and any crawler can open any title, so
 * these keep it bounded:
 *
 * - Votes. A title needs enough TMDB votes. The vote count only grows, so it measures lasting
 *   notability: a classic keeps its votes for decades, where TMDB's rolling popularity score
 *   spikes on new releases and has already decayed for old titles ("The Father" scores 8.0 but
 *   has 3,900 votes). It also reads 0 for a film that is not out yet, however hyped. Movies get
 *   many more votes than shows, so each type has its own bar (measured on TMDB in December 2026):
 *   2,000 votes is about the top 2,900 movies, 500 votes about the top 1,200 shows.
 * - Release. A title is released at least `MIN_AGE_DAYS` ago (default 30), because dubbing is
 *   documented after release. There is no upper age: old titles qualify on their votes alone.
 * - A cooldown. A title is queued at most once per `NAVIGATE_COOLDOWN` (enforced in the database
 *   from the archive of finished scans), so a title whose scan found nothing is not scanned again
 *   by every later visit.
 * - A short per-process memory, so repeat visits within the hour do not even call the database.
 *
 * Tune without a deploy in the server environment: `ENQUEUE_ON_NAVIGATE_MIN_VOTES_MOVIE`,
 * `ENQUEUE_ON_NAVIGATE_MIN_VOTES_TV` (a number, or `off` to stop queueing that type on navigation)
 * and `ENQUEUE_ON_NAVIGATE_MIN_AGE_DAYS`.
 */
export const DEFAULT_ENQUEUE_MIN_VOTES = { movie: 2000, tv: 500 } as const;
export const DEFAULT_ENQUEUE_MIN_AGE_DAYS = 30;
type NavigateMediaType = keyof typeof DEFAULT_ENQUEUE_MIN_VOTES;

/** A scan archived within this window keeps a title from being queued again. */
const NAVIGATE_COOLDOWN = "30 days";
/** How long this process remembers having handled a title, so it asks the database once. */
const HANDLED_MEMORY_MS = 60 * 60 * 1000;
const MAX_HANDLED = 5000;
const handledAt = new Map<string, number>();

/** Test hook: forget the titles this process already handled. */
export function resetEnqueueOnNavigateMemory(): void {
  handledAt.clear();
}

function recentlyHandled(key: string, now: number): boolean {
  const at = handledAt.get(key);
  if (at === undefined) return false;
  if (now - at < HANDLED_MEMORY_MS) return true;
  handledAt.delete(key);
  return false;
}

function rememberHandled(key: string, now: number): void {
  // Map keeps insertion order: drop the oldest entry first.
  if (handledAt.size >= MAX_HANDLED) {
    const oldest = handledAt.keys().next();
    if (!oldest.done) handledAt.delete(oldest.value);
  }
  handledAt.delete(key);
  handledAt.set(key, now);
}

type Env = Record<string, string | undefined>;

/** A non-negative number from the environment, `null` for `off`, the fallback otherwise. */
function readThreshold(name: string, fallback: number, env: Env): number | null {
  const raw = (env[name] ?? env[`NUXT_${name}`])?.trim();
  if (!raw) return fallback;
  if (["off", "false", "disabled"].includes(raw.toLowerCase())) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** The minimum TMDB vote count to queue a title of this type, or null when it is off. */
export function enqueueOnNavigateMinVotes(
  mediaType: NavigateMediaType,
  env: Env = process.env,
): number | null {
  return readThreshold(
    `ENQUEUE_ON_NAVIGATE_MIN_VOTES_${mediaType.toUpperCase()}`,
    DEFAULT_ENQUEUE_MIN_VOTES[mediaType],
    env,
  );
}

/** How many days ago a title must have been released. `off` is read as 0 (just released). */
export function enqueueOnNavigateMinAgeDays(env: Env = process.env): number {
  return readThreshold("ENQUEUE_ON_NAVIGATE_MIN_AGE_DAYS", DEFAULT_ENQUEUE_MIN_AGE_DAYS, env) ?? 0;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a title page should queue the title: nothing is saved for it yet, it is not adult, it
 * has a Wikidata id (the discovery starts from Wikipedia), it has been released for long enough
 * and its TMDB vote count reaches the threshold.
 */
export function shouldEnqueueOnNavigate(
  media: unknown,
  mediaType: NavigateMediaType,
  hasDubbingProjects: boolean,
  minVotes: number | null,
  minAgeDays: number,
  now: Date = new Date(),
): boolean {
  if (minVotes === null || hasDubbingProjects) return false;
  if (readProperty(media, "adult") === true) return false;
  if (!readPath(media, "external_ids", "wikidata_id")) return false;

  const voteCount = readProperty(media, "vote_count");
  if (typeof voteCount !== "number" || voteCount < minVotes) return false;

  const releaseDate = readProperty(
    media,
    mediaType === "movie" ? "release_date" : "first_air_date",
  );
  if (typeof releaseDate !== "string") return false;
  const released = Date.parse(releaseDate);
  return Number.isFinite(released) && now.getTime() - released >= minAgeDays * DAY_MS;
}

type EnqueueOnNavigateTarget = {
  mediaType: "movie" | "tv";
  mediaId: number;
  /** The TMDB details of the title. */
  media: unknown;
  hasDubbingProjects: boolean;
};

/** Queue the title in the background when the page qualifies. Never delays or fails the page. */
export function enqueueOnNavigate(event: H3Event, target: EnqueueOnNavigateTarget): void {
  // A deployment that does not own the crons must not add work to the shared queue.
  if (scheduledTasksDisabled()) return;
  const { mediaType, mediaId, media } = target;
  const qualifies = shouldEnqueueOnNavigate(
    media,
    mediaType,
    target.hasDubbingProjects,
    enqueueOnNavigateMinVotes(mediaType),
    enqueueOnNavigateMinAgeDays(),
  );
  if (!qualifies) return;

  const memoryKey = `${mediaType}:${mediaId}`;
  if (recentlyHandled(memoryKey, Date.now())) return;

  scheduleBackgroundTask(
    event,
    async () => {
      const { data, error } = await useSupabaseAdmin(event).rpc("enqueue_media_fetch_on_navigate", {
        p_media_type: mediaType,
        p_tmdb_id: mediaId,
        p_cooldown: NAVIGATE_COOLDOWN,
      });
      if (error) {
        if (error.message?.includes("already in the")) {
          rememberHandled(memoryKey, Date.now());
        } else {
          // Not remembered: the next visit may succeed.
          console.error(`Failed to lazily enqueue ${mediaType} ${mediaId}:`, error);
        }
        return;
      }
      rememberHandled(memoryKey, Date.now());
      // No message id: a scan of this title finished within the cooldown, so nothing was queued.
      if (data === null) return;

      const rawTitle = readProperty(media, mediaType === "movie" ? "title" : "name");
      const title = typeof rawTitle === "string" && rawTitle ? rawTitle : String(mediaId);
      const posterPath = readProperty(media, "poster_path");
      await sendDiscordAdminNotification(
        "Media Enqueued (Auto)",
        `Automatically enqueued ${mediaType === "movie" ? "movie" : "TV show"} **${title}** (TMDB: ${mediaId}) for all-languages dubbing discovery.`,
        {
          queue: "wiki_discovery",
          ...(typeof posterPath === "string" && posterPath
            ? { imageUrl: `https://image.tmdb.org/t/p/w500${posterPath}` }
            : {}),
          url: `/${mediaType === "movie" ? "movie" : "show"}/${mediaId}`,
          color: 0x5865f2,
          routine: true,
          event,
        },
      );
    },
    `${mediaType} discovery`,
  );
}
