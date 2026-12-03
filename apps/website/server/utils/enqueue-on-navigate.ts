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
 * only titles popular enough for visitors to care about are queued. TMDB's popularity is a
 * rolling score: the daily trending top 10 sit far above 100, well-known titles are roughly
 * 20 to 60, and the long tail is a few points. The default of 20 keeps the long tail out.
 * Tune it without a deploy through `ENQUEUE_ON_NAVIGATE_MIN_POPULARITY` in the server
 * environment: a number, or `off` to stop queueing on navigation.
 */
export const DEFAULT_ENQUEUE_MIN_POPULARITY = 20;

/** The minimum TMDB popularity to queue a title, or null when queueing on navigation is off. */
export function enqueueOnNavigateMinPopularity(
  env: Record<string, string | undefined> = process.env,
): number | null {
  const raw = (
    env.ENQUEUE_ON_NAVIGATE_MIN_POPULARITY ?? env.NUXT_ENQUEUE_ON_NAVIGATE_MIN_POPULARITY
  )?.trim();
  if (!raw) return DEFAULT_ENQUEUE_MIN_POPULARITY;
  if (["off", "false", "disabled"].includes(raw.toLowerCase())) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_ENQUEUE_MIN_POPULARITY;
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
  if (
    !shouldEnqueueOnNavigate(
      target.media,
      target.hasDubbingProjects,
      enqueueOnNavigateMinPopularity(),
    )
  ) {
    return;
  }

  const { mediaType, mediaId, media } = target;
  scheduleBackgroundTask(
    event,
    async () => {
      const { error } = await useSupabaseAdmin(event).rpc("enqueue_media_fetch", {
        p_media_type: mediaType,
        p_tmdb_id: mediaId,
        p_season_number: undefined,
        p_episode_number: undefined,
      });
      if (error) {
        if (!error.message?.includes("already in the")) {
          console.error(`Failed to lazily enqueue ${mediaType} ${mediaId}:`, error);
        }
        return;
      }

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
