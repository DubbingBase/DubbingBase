import type { H3Event } from "h3";
import { readProperty, readPath } from "@app/shared-logic";
import { scheduleBackgroundTask } from "./background";
import { useSupabaseAdmin } from "./db/client";
import { sendDiscordAdminNotification } from "./notifications/discord";
import { scheduledTasksDisabled } from "./scheduled-tasks";

/**
 * Lazy discovery: opening a popular title that has no dubbing data yet queues it for the
 * Wikipedia dubbing discovery, so its cast shows up without an admin adding it by hand.
 *
 * Each queued title costs a Wikipedia read and LLM calls, and any crawler can open any title, so
 * three things keep it bounded:
 *
 * - Popularity. TMDB's score is a rolling number and the two media types sit on different scales
 *   (measured on TMDB's popularity ranking in December 2026): a movie needs about 10 to be in the
 *   top 1,100, a TV show about 50. One shared threshold would admit the top 300 movies but the
 *   top 4,000 shows. The defaults give each type a bar of roughly the top thousand.
 * - A cooldown. A title is queued at most once per `NAVIGATE_COOLDOWN` (enforced in the database
 *   from the archive of finished scans), so a title whose scan found nothing is not scanned again
 *   by every later visit.
 * - A short per-process memory, so repeat visits within the hour do not even call the database.
 *
 * Tune the thresholds without a deploy with `ENQUEUE_ON_NAVIGATE_MIN_POPULARITY_MOVIE` and
 * `ENQUEUE_ON_NAVIGATE_MIN_POPULARITY_TV` in the server environment: a number, or `off` to stop
 * queueing that type on navigation.
 */
export const DEFAULT_ENQUEUE_MIN_POPULARITY = { movie: 10, tv: 50 } as const;
type NavigateMediaType = keyof typeof DEFAULT_ENQUEUE_MIN_POPULARITY;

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

/** The minimum TMDB popularity to queue a title of this type, or null when it is off. */
export function enqueueOnNavigateMinPopularity(
  mediaType: NavigateMediaType,
  env: Record<string, string | undefined> = process.env,
): number | null {
  const name = `ENQUEUE_ON_NAVIGATE_MIN_POPULARITY_${mediaType.toUpperCase()}`;
  const raw = (env[name] ?? env[`NUXT_${name}`])?.trim();
  const fallback = DEFAULT_ENQUEUE_MIN_POPULARITY[mediaType];
  if (!raw) return fallback;
  if (["off", "false", "disabled"].includes(raw.toLowerCase())) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Whether a title page should queue the title: nothing is saved for it yet, it is not adult, it
 * has a Wikidata id (the discovery starts from Wikipedia) and its TMDB popularity reaches the
 * threshold.
 */
export function shouldEnqueueOnNavigate(
  media: unknown,
  hasDubbingProjects: boolean,
  minPopularity: number | null,
): boolean {
  if (minPopularity === null || hasDubbingProjects) return false;
  if (readProperty(media, "adult") === true) return false;
  if (!readPath(media, "external_ids", "wikidata_id")) return false;
  const popularity = readProperty(media, "popularity");
  return typeof popularity === "number" && popularity >= minPopularity;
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
  const minPopularity = enqueueOnNavigateMinPopularity(mediaType);
  if (!shouldEnqueueOnNavigate(media, target.hasDubbingProjects, minPopularity)) return;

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
