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
 *   500 votes is about the top 8,300 movies, 100 votes about the top 4,500 shows.
 * - Release. A title is released at least `MIN_AGE_DAYS` ago, because dubbing is documented after
 *   release. There is no upper age: old titles qualify on their votes alone.
 * - A cooldown (enforced in the database from the archive of finished scans), so a title whose
 *   scan found nothing is not scanned again by every later visit. A fresh release retries often,
 *   because its credits arrive over the first weeks; an older title waits a month.
 * - A short per-process memory, so repeat visits within the hour do not even call the database.
 *
 * The values are constants: change them here.
 */
const MIN_VOTES = { movie: 500, tv: 100 } as const;
const MIN_AGE_DAYS = 7;
type NavigateMediaType = keyof typeof MIN_VOTES;

/** A scan archived within this window keeps a title from being queued again. */
const COOLDOWN = "30 days";
/** A title released less than `FRESH_RELEASE_DAYS` ago keeps the shorter cooldown. */
const FRESH_RELEASE_DAYS = 60;
const FRESH_COOLDOWN = "3 days";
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
  now: Date = new Date(),
): boolean {
  if (hasDubbingProjects) return false;
  if (readProperty(media, "adult") === true) return false;
  if (!readPath(media, "external_ids", "wikidata_id")) return false;

  const voteCount = readProperty(media, "vote_count");
  if (typeof voteCount !== "number" || voteCount < MIN_VOTES[mediaType]) return false;

  const released = releaseTime(media, mediaType);
  return released !== null && now.getTime() - released >= MIN_AGE_DAYS * DAY_MS;
}

/** The release time of a title in milliseconds, or null without a usable release date. */
function releaseTime(media: unknown, mediaType: NavigateMediaType): number | null {
  const releaseDate = readProperty(
    media,
    mediaType === "movie" ? "release_date" : "first_air_date",
  );
  if (typeof releaseDate !== "string") return null;
  const released = Date.parse(releaseDate);
  return Number.isFinite(released) ? released : null;
}

/** How long a finished scan keeps the title from being queued again. */
export function navigateCooldown(
  media: unknown,
  mediaType: NavigateMediaType,
  now: Date = new Date(),
): string {
  const released = releaseTime(media, mediaType);
  const isFresh = released !== null && now.getTime() - released < FRESH_RELEASE_DAYS * DAY_MS;
  return isFresh ? FRESH_COOLDOWN : COOLDOWN;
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
  if (!shouldEnqueueOnNavigate(media, mediaType, target.hasDubbingProjects)) return;

  const memoryKey = `${mediaType}:${mediaId}`;
  if (recentlyHandled(memoryKey, Date.now())) return;

  scheduleBackgroundTask(
    event,
    async () => {
      const { data, error } = await useSupabaseAdmin(event).rpc("enqueue_media_fetch_on_navigate", {
        p_media_type: mediaType,
        p_tmdb_id: mediaId,
        p_cooldown: navigateCooldown(media, mediaType),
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
