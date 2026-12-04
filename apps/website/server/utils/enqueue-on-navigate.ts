import type { H3Event } from "h3";
import { readProperty, readPath } from "@app/shared-logic";
import { scheduleBackgroundTask } from "./background";
import { useSupabaseAdmin } from "./db/client";
import { sendDiscordAdminNotification } from "./notifications/discord";
import { scheduledTasksDisabled } from "./scheduled-tasks";
import { useWikipediaCache } from "./index";
import { resolveNavigateCandidate } from "./navigate-candidate";

/**
 * Lazy discovery: opening a well-known movie, TV show or video game that has no dubbing data yet
 * queues it for the Wikipedia dubbing discovery, so its cast shows up without an admin adding it
 * by hand.
 *
 * Each queued title costs a Wikipedia read and LLM calls, and any crawler can open any title, so
 * these keep it bounded:
 *
 * - Votes. A title needs enough TMDB votes. The vote count only grows, so it measures lasting
 *   notability: a classic keeps its votes for decades, where TMDB's rolling popularity score
 *   spikes on new releases and has already decayed for old titles ("The Father" scores 8.0 but
 *   has 3,900 votes). It also reads 0 for a film that is not out yet, however hyped. Movies get
 *   many more votes than shows, so each type has its own bar (measured on TMDB in December 2026):
 *   500 votes is about the top 8,300 movies, 100 votes about the top 4,500 shows. Games use
 *   IGDB's rating count: 50 ratings is about the top 2,950 of the 323,000 main games.
 * - Release. A title is released at least `MIN_AGE_DAYS` ago, because dubbing is documented after
 *   release. There is no upper age: old titles qualify on their votes alone.
 * - Quality. Titles that cannot have a documented dubbing are skipped: movies that are not
 *   released, extras and shorts (under 40 minutes), news, talk, reality and video shows, and
 *   erotic games, on top of adult movies and shows and anything but a main game.
 * - A Wikidata check before queueing, in the background. The title must have a Wikidata item that
 *   is really it, with at least one Wikipedia article. A game is found by its IGDB id (never by
 *   a name that a namesake could share). The item is passed to the scan, which then neither
 *   refetches TMDB nor searches a game's name. No item or no article: nothing is queued.
 * - A cooldown (enforced in the database from the archive of finished scans), so a title whose
 *   scan found nothing is not scanned again by every later visit. A fresh release retries often,
 *   because its credits arrive over the first weeks; an older title waits a month.
 * - A short per-process memory, so repeat visits within the hour (5 minutes after an error) do not
 *   even call Wikidata or the database.
 *
 * The values are constants: change them here.
 */
const MIN_VOTES = { movie: 500, tv: 100, video_game: 50 } as const;
/** IGDB `game_type`: main game, remake and remaster. DLC, bundles and ports are not scanned. */
const SCANNED_GAME_TYPES = [0, 8, 9];
/** Shorter than this is a short or an extra, not a feature film. */
const MIN_MOVIE_RUNTIME_MINUTES = 40;
/** TMDB show types with no dubbing to document. */
const EXCLUDED_SHOW_TYPES = ["News", "Reality", "Talk Show", "Video"];
/** IGDB theme "Erotic". */
const EROTIC_THEME_ID = 42;
const MIN_AGE_DAYS = 7;
type NavigateMediaType = keyof typeof MIN_VOTES;

/** A scan archived within this window keeps a title from being queued again. */
const COOLDOWN = "30 days";
/** A title released less than `FRESH_RELEASE_DAYS` ago keeps the shorter cooldown. */
const FRESH_RELEASE_DAYS = 60;
const FRESH_COOLDOWN = "3 days";
/** How long this process remembers having handled a title, so it asks the database once. */
const HANDLED_MEMORY_MS = 60 * 60 * 1000;
/** After an error (Wikidata or the database unreachable or rate limiting) wait before asking again. */
const ERROR_PAUSE_MS = 5 * 60 * 1000;
const MAX_HANDLED = 5000;
/** When each handled title may be asked about again, as a timestamp. */
const handledUntil = new Map<string, number>();

/** Test hook: forget the titles this process already handled. */
export function resetEnqueueOnNavigateMemory(): void {
  handledUntil.clear();
}

function recentlyHandled(key: string, now: number): boolean {
  const until = handledUntil.get(key);
  if (until === undefined) return false;
  if (now < until) return true;
  handledUntil.delete(key);
  return false;
}

function rememberHandled(key: string, now: number, forMs: number = HANDLED_MEMORY_MS): void {
  // Map keeps insertion order: drop the oldest entry first.
  if (handledUntil.size >= MAX_HANDLED) {
    const oldest = handledUntil.keys().next();
    if (!oldest.done) handledUntil.delete(oldest.value);
  }
  handledUntil.delete(key);
  handledUntil.set(key, now + forMs);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a title page should queue the title: nothing is saved for it yet, it passes the quality
 * filters, it is released for long enough and its vote count reaches the threshold. This is the
 * cheap, synchronous part; the Wikidata check runs after it, in the background.
 */
export function shouldEnqueueOnNavigate(
  media: unknown,
  mediaType: NavigateMediaType,
  hasDubbingProjects: boolean,
  now: Date = new Date(),
): boolean {
  if (hasDubbingProjects) return false;
  if (!passesQualityFilters(media, mediaType)) return false;

  const votes = readProperty(media, mediaType === "video_game" ? "rating_count" : "vote_count");
  if (typeof votes !== "number" || votes < MIN_VOTES[mediaType]) return false;

  const released = releaseTime(media, mediaType);
  return released !== null && now.getTime() - released >= MIN_AGE_DAYS * DAY_MS;
}

/** What can be judged from the page data alone: no adult content, a real feature, a scannable game. */
function passesQualityFilters(media: unknown, mediaType: NavigateMediaType): boolean {
  if (mediaType === "video_game") {
    const gameType = readProperty(media, "game_type");
    if (typeof gameType !== "number" || !SCANNED_GAME_TYPES.includes(gameType)) return false;
    const themes = readProperty(media, "themes");
    return !(
      Array.isArray(themes) && themes.some((theme) => readProperty(theme, "id") === EROTIC_THEME_ID)
    );
  }

  if (readProperty(media, "adult") === true) return false;
  if (!readPath(media, "external_ids", "wikidata_id")) return false;
  if (mediaType === "movie") {
    const runtime = readProperty(media, "runtime");
    return (
      readProperty(media, "status") === "Released" &&
      readProperty(media, "video") !== true &&
      typeof runtime === "number" &&
      runtime >= MIN_MOVIE_RUNTIME_MINUTES
    );
  }
  const showType = readProperty(media, "type");
  return typeof showType === "string" && !EXCLUDED_SHOW_TYPES.includes(showType);
}

/** The release time of a title in milliseconds, or null without a usable release date. */
function releaseTime(media: unknown, mediaType: NavigateMediaType): number | null {
  if (mediaType === "video_game") {
    // IGDB gives Unix seconds.
    const seconds = readProperty(media, "first_release_date");
    return typeof seconds === "number" && Number.isFinite(seconds) ? seconds * 1000 : null;
  }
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
  mediaType: NavigateMediaType;
  /** The TMDB id of a movie or show, the IGDB id of a game. */
  mediaId: number;
  /** The TMDB details of a movie or show, the IGDB game. */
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
      let candidate: Awaited<ReturnType<typeof resolveNavigateCandidate>>;
      try {
        candidate = await resolveNavigateCandidate(media, mediaType, useWikipediaCache());
      } catch (error) {
        // Wikidata unreachable or rate limiting: pause briefly, then the next visit tries again.
        console.error(`Failed to check ${mediaType} ${mediaId} on Wikidata:`, error);
        rememberHandled(memoryKey, Date.now(), ERROR_PAUSE_MS);
        return;
      }
      if (!candidate) {
        // No Wikidata item or no Wikipedia article: nothing a scan could use.
        rememberHandled(memoryKey, Date.now());
        return;
      }

      const { data, error } = await useSupabaseAdmin(event).rpc("enqueue_media_fetch_on_navigate", {
        p_media_type: mediaType,
        p_tmdb_id: mediaId,
        p_cooldown: navigateCooldown(media, mediaType),
        p_wiki_id: candidate.wikiId,
        p_title: candidate.title,
        ...(candidate.posterPath ? { p_poster_path: candidate.posterPath } : {}),
      });
      if (error) {
        if (error.message?.includes("already in the")) {
          rememberHandled(memoryKey, Date.now());
        } else {
          // Pause briefly, then the next visit may succeed.
          console.error(`Failed to lazily enqueue ${mediaType} ${mediaId}:`, error);
          rememberHandled(memoryKey, Date.now(), ERROR_PAUSE_MS);
        }
        return;
      }
      rememberHandled(memoryKey, Date.now());
      // No message id: a scan of this title finished within the cooldown, so nothing was queued.
      if (data === null) return;

      const isGame = mediaType === "video_game";
      const rawTitle = readProperty(media, mediaType === "movie" ? "title" : "name");
      const title = typeof rawTitle === "string" && rawTitle ? rawTitle : String(mediaId);
      const kind = { movie: "movie", tv: "TV show", video_game: "video game" }[mediaType];
      const provider = isGame ? "IGDB" : "TMDB";
      const coverId = readPath(media, "cover", "image_id");
      const posterPath = readProperty(media, "poster_path");
      const imageUrl = isGame
        ? typeof coverId === "string" && coverId
          ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${coverId}.jpg`
          : undefined
        : typeof posterPath === "string" && posterPath
          ? `https://image.tmdb.org/t/p/w500${posterPath}`
          : undefined;
      await sendDiscordAdminNotification(
        "Media Enqueued (Auto)",
        `Automatically enqueued ${kind} **${title}** (${provider}: ${mediaId}) for all-languages dubbing discovery.`,
        {
          queue: "wiki_discovery",
          ...(imageUrl ? { imageUrl } : {}),
          url: `/${{ movie: "movie", tv: "show", video_game: "game" }[mediaType]}/${mediaId}`,
          color: 0x5865f2,
          routine: true,
          event,
        },
      );
    },
    `${mediaType} discovery`,
  );
}
