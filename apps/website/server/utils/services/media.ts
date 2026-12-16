import { useSupabaseAdmin } from "../db/client";
import { TMDBClient } from "../api/tmdb";
import { TVDBClient } from "../api/tvdb";
import { processMedia, cleanCharacterName } from "../urls/tmdb";
import { mediaPageAggregateCredits, mediaPageMovieCredits } from "../media-page-credits";
import { useCache, useIgdbClient, useOpenLibraryClient } from "../index";
import { createCacheNamespace } from "../cache";
import { edgeCache } from "../cache/edge";
import { CHARACTER_IMAGE_POSITIVE_TTL } from "../character-images";
import { buildCacheKey, hashCacheValue } from "../cache/constants";
import { MEDIA_EMBED, isRecord, readPath, readProperty } from "@app/shared-logic";
import { withContentRef } from "../db/queries";

const WIKIPEDIA_USER_AGENT = "DubbingBase/1.0 (https://dubbingbase.com; contact@dubbingbase.com)";

interface TmdbCredit {
  id: number;
  backdrop_path?: string | null;
  popularity?: number;
}

interface TmdbCastMember {
  id: number;
  name?: string;
  character?: string | null;
  profile_path?: string | null;
}

interface CharacterProfilePicture {
  id: number | string;
  name: string;
  image: string;
  tvdbPeopleId: number | string | null;
  performer?: string;
  movieId?: number;
  seriesId?: number;
}

interface TvdbCharacter {
  id: number | string;
  name: string;
  image?: string | null;
  peopleId?: number | string | null;
}

type MediaContentType =
  | "movie"
  | "tv"
  | "video_game"
  | "audiobook"
  | "advertisement"
  | "podcast"
  | "toy";

type MediaTarget = { contentType: MediaContentType; contentId: number };

function omitUnusedEpisodeFields(media: unknown): unknown {
  if (!isRecord(media)) return media;

  const episode = { ...media };
  delete episode.external_ids;
  delete episode.guest_stars;
  if (!isRecord(episode.credits)) return episode;

  const credits = { ...episode.credits };
  delete credits.crew;
  return {
    ...episode,
    credits: Array.isArray(credits.cast) ? mediaPageAggregateCredits(credits) : credits,
  };
}

function projectSeasonForMediaPage(media: unknown): unknown {
  if (!isRecord(media) || !Array.isArray(media.episodes)) return media;

  return {
    ...media,
    episodes: media.episodes.map((episode) => {
      if (!isRecord(episode)) return episode;

      return {
        episode_number: episode.episode_number,
        name: episode.name,
        air_date: episode.air_date,
        still_path: episode.still_path,
        vote_average: episode.vote_average,
      };
    }),
  };
}

function isTvdbCharacter(value: unknown): value is TvdbCharacter {
  return (
    isRecord(value) &&
    (typeof value.id === "number" || typeof value.id === "string") &&
    typeof value.name === "string" &&
    (value.image == null || typeof value.image === "string") &&
    (value.peopleId === undefined ||
      value.peopleId === null ||
      typeof value.peopleId === "number" ||
      typeof value.peopleId === "string")
  );
}

function isMediaContentType(value: string | null | undefined): value is MediaContentType {
  return (
    value === "movie" ||
    value === "tv" ||
    value === "video_game" ||
    value === "audiobook" ||
    value === "advertisement" ||
    value === "podcast" ||
    value === "toy"
  );
}

function isTmdbCredit(value: unknown): value is TmdbCredit {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "number" &&
    (value.backdrop_path === undefined ||
      value.backdrop_path === null ||
      typeof value.backdrop_path === "string") &&
    (value.popularity === undefined || typeof value.popularity === "number")
  );
}

function isTmdbPageCastMember(value: unknown): value is Record<string, unknown> & {
  id: number;
} {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    (value.name === undefined || typeof value.name === "string") &&
    (value.character === undefined ||
      value.character === null ||
      typeof value.character === "string") &&
    (value.profile_path === undefined ||
      value.profile_path === null ||
      typeof value.profile_path === "string")
  );
}

interface VoiceActorPageMedia {
  id: number;
  title?: string;
  name?: string;
  poster_path: string | null;
  backdrop_path: string | null;
  release_date?: string | null;
  first_air_date?: string | null;
  popularity?: number;
  vote_count?: number;
  credits: { cast: TmdbCastMember[] };
}

interface ProjectedVoiceActorPageMedia {
  media: VoiceActorPageMedia;
  complete: boolean;
}

interface VoiceActorPageTmdbMediaCacheValue {
  /** When the entries were fetched (epoch ms). Older entries are served once more while they refresh. */
  fetchedAt: number;
  /** Complete projections only: a title that failed or came back partial is absent, so it is retried. */
  medias: Record<string, VoiceActorPageMedia>;
}

interface VoiceActorPageTmdbBackdropCacheValue {
  backdropPath: string | null;
}

export const VOICE_ACTOR_PAGE_TMDB_BACKDROP_NAMESPACE =
  createCacheNamespace<VoiceActorPageTmdbBackdropCacheValue>();

function projectVoiceActorPageMedia(
  media: unknown,
  contentId: number,
  relevantActorIds: ReadonlySet<number>,
): ProjectedVoiceActorPageMedia | null {
  if (!isRecord(media)) return null;

  const value = media;
  const credits = isRecord(value.credits) ? value.credits : {};
  const complete =
    value.id === contentId &&
    isRecord(value.credits) &&
    Array.isArray(value.credits.cast) &&
    value.credits.cast.every(isTmdbPageCastMember);
  const cast: TmdbCastMember[] = [];

  if (Array.isArray(credits.cast)) {
    for (const credit of credits.cast) {
      if (!isTmdbPageCastMember(credit) || !relevantActorIds.has(credit.id)) continue;

      cast.push({
        id: credit.id,
        ...(typeof credit.name === "string" ? { name: credit.name } : {}),
        ...(typeof credit.character === "string"
          ? { character: cleanCharacterName(credit.character) }
          : credit.character === null
            ? { character: null }
            : {}),
        ...(typeof credit.profile_path === "string"
          ? { profile_path: credit.profile_path }
          : credit.profile_path === null
            ? { profile_path: null }
            : {}),
      });
    }
  }

  return {
    complete,
    media: {
      id: typeof value.id === "number" ? value.id : contentId,
      ...(typeof value.title === "string" ? { title: value.title } : {}),
      ...(typeof value.name === "string" ? { name: value.name } : {}),
      poster_path: typeof value.poster_path === "string" ? value.poster_path : null,
      backdrop_path: typeof value.backdrop_path === "string" ? value.backdrop_path : null,
      ...(typeof value.release_date === "string" || value.release_date === null
        ? { release_date: value.release_date }
        : {}),
      ...(typeof value.first_air_date === "string" || value.first_air_date === null
        ? { first_air_date: value.first_air_date }
        : {}),
      ...(typeof value.popularity === "number" ? { popularity: value.popularity } : {}),
      ...(typeof value.vote_count === "number" ? { vote_count: value.vote_count } : {}),
      credits: { cast },
    },
  };
}

function tmdbCastCredits(value: unknown): TmdbCredit[] {
  if (!isRecord(value) || !Array.isArray(value.cast) || !value.cast.every(isTmdbCredit)) {
    throw new Error("Incomplete TMDB person credits response");
  }
  return value.cast;
}

function voiceActorBackdropPath(personData: unknown): string | null {
  if (!isRecord(personData)) {
    throw new Error("Incomplete TMDB person response");
  }
  const allCredits = [
    ...tmdbCastCredits(personData.movie_credits),
    ...tmdbCastCredits(personData.tv_credits),
  ];
  allCredits.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  const best = allCredits.find((credit) => credit.backdrop_path);
  return best?.backdrop_path ?? null;
}

function indexTmdbCastByActorId(media: unknown): Map<number, TmdbCastMember> {
  if (!isRecord(media) || !isRecord(media.credits) || !Array.isArray(media.credits.cast)) {
    return new Map();
  }

  const castByActorId = new Map<number, TmdbCastMember>();
  for (const value of media.credits.cast) {
    if (!isRecord(value) || typeof value.id !== "number" || castByActorId.has(value.id)) {
      continue;
    }

    castByActorId.set(value.id, {
      id: value.id,
      ...(typeof value.name === "string" ? { name: value.name } : {}),
      ...(typeof value.character === "string" || value.character === null
        ? { character: value.character }
        : {}),
      ...(typeof value.profile_path === "string" || value.profile_path === null
        ? { profile_path: value.profile_path }
        : {}),
    });
  }

  return castByActorId;
}

export const WIKIPEDIA_ACTOR_URL_NAMESPACE = createCacheNamespace<string | null>();
type TvdbCharactersResult = {
  characters: CharacterProfilePicture[];
  tvdbId: number | null;
  degraded?: boolean;
};
const TVDB_CHARACTER_NEGATIVE_TTL = 7 * 24 * 60 * 60;
export const MEDIA_TVDB_CHARACTERS_NAMESPACE = createCacheNamespace<TvdbCharactersResult>();

async function fetchPotentialWikipediaUrl(
  firstname: string,
  lastname: string,
  cache: ReturnType<typeof useCache>,
): Promise<string | null> {
  try {
    const name = `${firstname} ${lastname}`.trim();
    if (!name) return null;

    const cacheKey = buildCacheKey({
      provider: "wikipedia",
      resource: "voice-actor-url",
      query: name,
      language: "fr",
    });
    return await cache.getOrFetch(
      WIKIPEDIA_ACTOR_URL_NAMESPACE,
      cacheKey,
      async () => {
        // Search Wikidata for the person
        const searchUrl = `https://wikidata.org/w/api.php?action=wbsearchentities&format=json&search=${encodeURIComponent(name)}&language=fr`;
        const searchRes = await fetch(searchUrl, {
          headers: { "User-Agent": WIKIPEDIA_USER_AGENT },
        });
        if (!searchRes.ok) return null;

        const searchData: unknown = await searchRes.json();
        const searchResults = readProperty(searchData, "search");
        if (!Array.isArray(searchResults) || searchResults.length === 0) return null;

        const bestMatch: unknown = searchResults[0];
        if (!isRecord(bestMatch)) return null;
        const bestMatchId = String(bestMatch.id);

        // Get sitelinks for French Wikipedia
        const entityUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&props=sitelinks&format=json&ids=${bestMatchId}&sitefilter=frwiki`;
        const entityRes = await fetch(entityUrl, {
          headers: { "User-Agent": WIKIPEDIA_USER_AGENT },
        });
        if (!entityRes.ok) return null;

        const entityData: unknown = await entityRes.json();
        const title = readPath(entityData, "entities", bestMatchId, "sitelinks", "frwiki", "title");
        if (typeof title !== "string" || !title) return null;

        return `https://fr.wikipedia.org/wiki/${encodeURI(title.replace(/ /g, "_"))}`;
      },
      { ttl: "STABLE", cachePolicy: "persistent" },
    );
  } catch (e) {
    console.error("Failed to fetch potential Wikipedia URL:", e);
    return null;
  }
}

/** A stored page is served as is for this long; later it is served once more while a refresh runs. */
const PAGE_MEDIA_REVALIDATE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
/** Entries outlive the revalidation window, so a stale one can still be served instantly. */
const PAGE_MEDIA_STORE_TTL_SECONDS = 30 * 24 * 60 * 60;

interface PageMediaResult {
  media: VoiceActorPageMedia | null;
  /** False when the provider answer was partial: served for this render, never stored. */
  complete: boolean;
}

/** The provider fan-out of one voice actor page, which keeps running after a render stops waiting. */
interface PageMediaJob {
  /** Titles fetched so far, readable while the job runs. */
  results: Map<string, PageMediaResult>;
  finished: boolean;
  /** Settles when the job is over; never rejects. */
  done: Promise<void>;
}

// In-flight coalescing per process only (like `getOrFetch`): never a value cache. A render that
// hits the time budget leaves its job here, so the next request joins it instead of restarting it.
const PAGE_MEDIA_JOBS = new Map<string, PageMediaJob>();

function startPageMediaJob(options: {
  key: string;
  targets: MediaTarget[];
  concurrency: number;
  fetchTarget: (target: MediaTarget) => Promise<PageMediaResult>;
  onFinish: (results: ReadonlyMap<string, PageMediaResult>) => Promise<void>;
}): PageMediaJob {
  const job: PageMediaJob = { results: new Map(), finished: false, done: Promise.resolve() };
  let nextIndex = 0;
  job.done = Promise.all(
    Array.from({ length: Math.min(options.concurrency, options.targets.length) }, async () => {
      while (true) {
        const target = options.targets[nextIndex++];
        if (!target) return;
        job.results.set(
          `${target.contentType}:${target.contentId}`,
          await options.fetchTarget(target),
        );
      }
    }),
  )
    .then(() => options.onFinish(job.results))
    .catch((error: unknown) => {
      console.error("Voice actor page media job failed:", error);
    })
    .finally(() => {
      job.finished = true;
      if (PAGE_MEDIA_JOBS.get(options.key) === job) PAGE_MEDIA_JOBS.delete(options.key);
    });
  PAGE_MEDIA_JOBS.set(options.key, job);
  return job;
}

/** Resolves when `promise` does or after `ms`, whichever comes first. */
async function waitUpTo(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      promise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export class MediaService {
  constructor(
    private tmdbClient: TMDBClient,
    private acceptLanguage?: string,
  ) {}

  async getVoiceActorWithWorkAndMedia(
    voiceActorId: number,
    language?: string,
    options: {
      includePotentialWikipediaUrl?: boolean;
      /**
       * Stop waiting for provider data after this long. The fetches carry on in the background and
       * the result says `pending`, so a render can answer with what is ready. Unset: wait for all.
       */
      providerBudgetMs?: number;
    } = {},
  ) {
    const supabase = useSupabaseAdmin();

    const { data: voiceActor, error: vaError } = await supabase
      .from("voice_actors")
      .select(
        `*, work(id, actor_id, performance, note, character_name, reviewed_status, dubbing_projects(${MEDIA_EMBED}, studios(id, name, logo_url)))`,
      )
      .eq("id", voiceActorId)
      .single();

    if (vaError?.code === "PGRST116") {
      throw createError({
        statusCode: 404,
        statusMessage: "Voice actor not found",
      });
    }
    if (vaError) {
      throw createError({
        statusCode: 500,
        statusMessage: "Failed to fetch voice actor",
      });
    }
    if (!voiceActor) {
      throw createError({
        statusCode: 404,
        statusMessage: "Voice actor not found",
      });
    }

    // Expose the provider reference of each project as `content_id`/`content_type` (kept in the response).
    const workItems = (voiceActor.work || []).map((work) => ({
      ...work,
      dubbing_projects: work.dubbing_projects ? withContentRef(work.dubbing_projects) : null,
    }));
    const relevantActorIds = new Set<number>();
    for (const work of workItems) {
      if (typeof work.actor_id === "number") relevantActorIds.add(work.actor_id);
    }

    // 1. Deduplicate media requests by (contentType + contentId)
    const uniqueTargetsMap = new Map<string, MediaTarget>();
    for (const work of workItems) {
      const contentId = work.dubbing_projects?.content_id;
      const contentType = work.dubbing_projects?.content_type;
      if (contentId && isMediaContentType(contentType)) {
        uniqueTargetsMap.set(`${contentType}:${contentId}`, {
          contentType,
          contentId,
        });
      }
    }
    const uniqueTargets = Array.from(uniqueTargetsMap.values());

    // 2. Fetch unique media items with a concurrency-limited pool.
    // Serial batches stall on the slowest straggler; a pool keeps CONCURRENCY
    // requests in flight and starts the next target as soon as one finishes.
    // At most 6 concurrent provider calls; more only queue and invite provider 429s.
    const CONCURRENCY = 6;
    const tmdbLanguage =
      (language || this.acceptLanguage || "fr-FR").split(",")[0]?.trim() || "fr-FR";
    const tmdbPersonId = voiceActor.tmdb_id;

    // Independent tail work (backdrop person credits, Wikipedia fallback)
    // starts now so it overlaps the media fan-out instead of running after it.
    const fetchPersonBackdrop = async () => {
      if (!tmdbPersonId) return null;
      const cache = useCache();
      const cacheKey = buildCacheKey({
        provider: "tmdb",
        resource: "voice-actor-page-backdrop",
        id: tmdbPersonId,
        language: tmdbLanguage,
      });
      let fetchedFromTmdb = false;

      try {
        const person = await cache.getOrFetch(
          VOICE_ACTOR_PAGE_TMDB_BACKDROP_NAMESPACE,
          cacheKey,
          async () => {
            fetchedFromTmdb = true;
            const personData = await this.tmdbClient.get(
              `person/${tmdbPersonId}`,
              { append_to_response: "movie_credits,tv_credits" },
              tmdbLanguage,
            );
            return { backdropPath: voiceActorBackdropPath(personData) };
          },
          { cachePolicy: "read-only" },
        );
        if (fetchedFromTmdb) await cache.set(cacheKey, person, "STABLE");
        return person;
      } catch (e) {
        console.error("Failed to compute voice actor backdrop:", e);
        return null;
      }
    };
    const wikipediaPromise =
      options.includePotentialWikipediaUrl !== false &&
      !voiceActor.tmdb_id &&
      voiceActor.firstname &&
      voiceActor.lastname
        ? fetchPotentialWikipediaUrl(voiceActor.firstname, voiceActor.lastname, useCache()).catch(
            () => null,
          )
        : Promise.resolve(null);

    const fetchTmdbMedia = async ({ contentType, contentId }: MediaTarget) => {
      try {
        const tmdbType = contentType === "tv" ? "tv" : "movie";
        const tmdbMedia = await this.tmdbClient.getMediaWithCredits(
          tmdbType,
          contentId,
          tmdbLanguage,
          { includeExternalIds: false },
        );
        return projectVoiceActorPageMedia(tmdbMedia, contentId, relevantActorIds);
      } catch (err) {
        console.error(`Failed to fetch TMDB ${contentType} ${contentId} for voice actor:`, err);
        return null;
      }
    };

    const fetchTarget = async ({ contentType, contentId }: MediaTarget) => {
      if (contentType === "audiobook") {
        try {
          const openLibraryClient = useOpenLibraryClient();
          const book = await openLibraryClient.getBook(contentId);
          if (!book) {
            return {
              key: `${contentType}:${contentId}`,
              data: {
                media: null,
              },
            };
          }
          const processedBook = {
            id: book.id,
            title: book.title,
            name: book.title,
            overview: book.description || "",
            poster_path: book.cover_url || null,
            backdrop_path: null,
            release_date:
              book.release_date ||
              (book.first_publish_year ? `${book.first_publish_year}-01-01` : "1970-01-01"),
            first_air_date:
              book.release_date ||
              (book.first_publish_year ? `${book.first_publish_year}-01-01` : "1970-01-01"),
            media_type: "audiobook" as const,
            popularity: book.popularity || 0,
            vote_count: typeof book.vote_count === "number" ? book.vote_count : 0,
            credits: { cast: [] },
          };
          return {
            key: `${contentType}:${contentId}`,
            data: {
              media: processedBook,
            },
          };
        } catch (err) {
          console.error(`Failed to fetch OpenLibrary book ${contentId} for voice actor:`, err);
          return {
            key: `${contentType}:${contentId}`,
            data: {
              media: null,
            },
          };
        }
      }

      if (contentType === "video_game") {
        try {
          const igdbClient = useIgdbClient();
          const game = await igdbClient.getGame(contentId);
          if (!game) {
            return {
              key: `${contentType}:${contentId}`,
              data: {
                media: null,
              },
            };
          }
          const processedGame = {
            id: game.id,
            title: game.name,
            name: game.name,
            overview: game.summary || "",
            poster_path: game.cover?.image_id ?? null,
            backdrop_path: game.screenshots?.[0]?.image_id ?? game.artworks?.[0]?.image_id ?? null,
            release_date: game.first_release_date
              ? new Date(game.first_release_date * 1000).toISOString().split("T")[0]
              : "1970-01-01",
            first_air_date: game.first_release_date
              ? new Date(game.first_release_date * 1000).toISOString().split("T")[0]
              : "1970-01-01",
            media_type: "video_game" as const,
            popularity: typeof game.rating === "number" ? game.rating : 0,
            vote_count: typeof game.rating_count === "number" ? game.rating_count : 0,
            credits: { cast: [] },
          };
          return {
            key: `${contentType}:${contentId}`,
            data: {
              media: processedGame,
            },
          };
        } catch (err) {
          console.error(`Failed to fetch IGDB game ${contentId} for voice actor:`, err);
          return {
            key: `${contentType}:${contentId}`,
            data: {
              media: null,
            },
          };
        }
      }

      if (contentType === "podcast") {
        try {
          const podcastClient = usePodcastClient();
          const podcast = await podcastClient.getPodcast(contentId);
          if (!podcast) {
            return {
              key: `${contentType}:${contentId}`,
              data: {
                media: null,
              },
            };
          }
          const processedPodcast = {
            id: podcast.id,
            title: podcast.title,
            name: podcast.title,
            overview: podcast.description || "",
            poster_path: podcast.cover_url || null,
            backdrop_path: null,
            release_date: podcast.release_date || "1970-01-01",
            first_air_date: podcast.release_date || "1970-01-01",
            media_type: "podcast" as const,
            popularity: podcast.popularity || 0,
            vote_count: 0,
            credits: { cast: [] },
          };
          return {
            key: `${contentType}:${contentId}`,
            data: {
              media: processedPodcast,
            },
          };
        } catch (err) {
          console.error(`Failed to fetch podcast ${contentId}:`, err);
          return {
            key: `${contentType}:${contentId}`,
            data: {
              media: null,
            },
          };
        }
      }

      if (contentType === "advertisement") {
        try {
          const adClient = useAdvertisementClient();
          const ad = await adClient.getAdvertisement(contentId);
          const processedAd = {
            id: ad?.id || contentId,
            title: ad?.title || `Spot Publicitaire #${contentId}`,
            name: ad?.title || `Spot Publicitaire #${contentId}`,
            overview: ad?.description || "",
            poster_path: ad?.poster_url || null,
            backdrop_path: null,
            release_date: ad?.year ? `${ad.year}-01-01` : "1970-01-01",
            first_air_date: ad?.year ? `${ad.year}-01-01` : "1970-01-01",
            media_type: "advertisement" as const,
            popularity: 0,
            vote_count: 0,
            credits: { cast: [] },
          };
          return {
            key: `${contentType}:${contentId}`,
            data: {
              media: processedAd,
            },
          };
        } catch (err) {
          console.error(`Failed to fetch ad ${contentId}:`, err);
          return {
            key: `${contentType}:${contentId}`,
            data: {
              media: null,
            },
          };
        }
      }

      if (contentType === "toy") {
        try {
          const toyClient = useToyClient();
          const toy = await toyClient.getToy(contentId);
          const processedToy = {
            id: toy?.id || contentId,
            title: toy?.name || `Objet Connecté #${contentId}`,
            name: toy?.name || `Objet Connecté #${contentId}`,
            overview: toy?.description || "",
            poster_path: toy?.cover_url || null,
            backdrop_path: null,
            release_date: toy?.release_year ? `${toy.release_year}-01-01` : "1970-01-01",
            first_air_date: toy?.release_year ? `${toy.release_year}-01-01` : "1970-01-01",
            media_type: "toy" as const,
            popularity: 0,
            vote_count: 0,
            credits: { cast: [] },
          };
          return {
            key: `${contentType}:${contentId}`,
            data: {
              media: processedToy,
            },
          };
        } catch (err) {
          console.error(`Failed to fetch toy ${contentId}:`, err);
          return {
            key: `${contentType}:${contentId}`,
            data: {
              media: null,
            },
          };
        }
      }

      // ponytail: no TVDB character lookup here. It costs up to 3 slow
      // requests per media (Wikidata + TVDB search + TVDB fetch) and resolved
      // 0 images across 130+ sampled works. Detail pages keep their own
      // single lookup via getCharacterProfilePictures; add a lazy endpoint
      // if thumbnails ever matter here.
      return {
        key: `${contentType}:${contentId}`,
        data: {
          media: (await fetchTmdbMedia({ contentType, contentId }))?.media ?? null,
        },
      };
    };

    const mediaKeyOf = ({ contentType, contentId }: MediaTarget) => `${contentType}:${contentId}`;
    const fetchPageTarget = async (target: MediaTarget): Promise<PageMediaResult> => {
      if (target.contentType === "movie" || target.contentType === "tv") {
        const projection = await fetchTmdbMedia(target);
        return { media: projection?.media ?? null, complete: projection?.complete ?? false };
      }
      const fetched = await fetchTarget(target);
      return { media: fetched.data.media, complete: true };
    };

    const tmdbTargets = uniqueTargets.filter(
      (target) => target.contentType === "movie" || target.contentType === "tv",
    );
    const otherTargets = uniqueTargets.filter(
      (target) => target.contentType !== "movie" && target.contentType !== "tv",
    );

    // One stored entry per voice actor and language (one write per page rebuild). It keeps every
    // title fetched so far: adding a work only fetches the new title, and an entry past its
    // revalidation window is served at once while a background job refreshes it.
    const cache = useCache();
    const pageKey = buildCacheKey({
      provider: "tmdb",
      resource: "voice-actor-page-media",
      id: voiceActorId,
      language: tmdbLanguage,
      params: {
        actors: hashCacheValue(JSON.stringify(Array.from(relevantActorIds).sort((a, b) => a - b))),
        v: 3,
      },
    });
    const stored =
      tmdbTargets.length > 0 ? await cache.read<VoiceActorPageTmdbMediaCacheValue>(pageKey) : null;
    const known = stored?.medias ?? {};
    const missingTmdbTargets = tmdbTargets.filter(
      (target) => !Object.hasOwn(known, mediaKeyOf(target)),
    );
    const mustRefresh =
      stored !== null && Date.now() - stored.fetchedAt > PAGE_MEDIA_REVALIDATE_AFTER_MS;
    // Other providers keep their own caches and are not part of the stored entry.
    const needsProviderData = missingTmdbTargets.length > 0 || otherTargets.length > 0;
    const targetsToFetch = [...(mustRefresh ? tmdbTargets : missingTmdbTargets), ...otherTargets];

    let job = PAGE_MEDIA_JOBS.get(pageKey);
    if (!job && targetsToFetch.length > 0) {
      job = startPageMediaJob({
        key: pageKey,
        targets: targetsToFetch,
        concurrency: CONCURRENCY,
        fetchTarget: fetchPageTarget,
        onFinish: async (results) => {
          const medias: Record<string, VoiceActorPageMedia> = {};
          let fetchedAny = false;
          for (const target of tmdbTargets) {
            const key = mediaKeyOf(target);
            const fresh = results.get(key);
            if (fresh?.complete && fresh.media) {
              medias[key] = fresh.media;
              fetchedAny = true;
            } else if (Object.hasOwn(known, key) && known[key]) {
              medias[key] = known[key];
            }
          }
          if (!fetchedAny) return;
          const value: VoiceActorPageTmdbMediaCacheValue = { fetchedAt: Date.now(), medias };
          await cache.set(pageKey, value, PAGE_MEDIA_STORE_TTL_SECONDS);
        },
      });
    }
    if (job && needsProviderData) {
      await (options.providerBudgetMs === undefined
        ? job.done
        : waitUpTo(job.done, options.providerBudgetMs));
    }

    const fetchedResultsMap = new Map<string, PageMediaResult>();
    for (const [key, media] of Object.entries(known)) {
      fetchedResultsMap.set(key, { media, complete: true });
    }
    if (job) {
      for (const [key, result] of job.results) fetchedResultsMap.set(key, result);
    }
    const pending = job !== undefined && !job.finished && needsProviderData;

    // 3. Construct compact enhancedWorks on the server (avoids sending massive raw cast lists)
    const enhancedWorks = [];
    const compactMediasMap = new Map<
      string,
      {
        id: number;
        title: string;
        name: string;
        poster_path: string | null;
        backdrop_path: string | null;
        release_date: string | null | undefined;
        first_air_date: string | null | undefined;
        media_type: string;
        popularity: number;
        vote_count: number;
        credits?: { cast?: TmdbCastMember[] };
      }
    >();
    const castByMediaAndActorId = new Map<string, Map<number, TmdbCastMember>>();

    for (const work of workItems) {
      const contentId = work.dubbing_projects?.content_id;
      const contentType = work.dubbing_projects?.content_type;
      if (!contentId || !isMediaContentType(contentType)) continue;

      const mediaResult = fetchedResultsMap.get(`${contentType}:${contentId}`);
      if (!mediaResult || !mediaResult.media) continue;

      const fullMedia = mediaResult.media;
      const mediaKey = `${contentType}:${contentId}`;
      let castByActorId = castByMediaAndActorId.get(mediaKey);
      if (!castByActorId) {
        castByActorId = indexTmdbCastByActorId(fullMedia);
        castByMediaAndActorId.set(mediaKey, castByActorId);
      }

      let actorData: {
        id: number;
        name: string | undefined;
        character: string | null | undefined;
        profile_picture: string | undefined;
      } = {
        id: work.actor_id || 0,
        name: "",
        character: "",
        profile_picture: undefined,
      };
      let characterName = work.character_name || undefined;

      const castMember =
        typeof work.actor_id === "number" ? castByActorId.get(work.actor_id) : undefined;
      if (castMember) {
        actorData = {
          id: castMember.id,
          name: castMember.name,
          character: castMember.character,
          profile_picture: castMember.profile_path || undefined,
        };
        if (!characterName) {
          characterName = castMember.character || undefined;
        }
      }

      const sortDate = fullMedia.release_date || fullMedia.first_air_date || "9999-12-31";

      const compactMedia = {
        id: fullMedia.id,
        title: fullMedia.title || fullMedia.name || "Unknown",
        name: fullMedia.name || fullMedia.title || "Unknown",
        poster_path: fullMedia.poster_path || null,
        backdrop_path: fullMedia.backdrop_path || null,
        release_date: fullMedia.release_date,
        first_air_date: fullMedia.first_air_date,
        media_type: contentType,
        popularity: fullMedia.popularity || 0,
        vote_count: typeof fullMedia.vote_count === "number" ? fullMedia.vote_count : 0,
      };

      if (!compactMediasMap.has(mediaKey)) {
        compactMediasMap.set(mediaKey, compactMedia);
      }

      const searchText =
        `${compactMedia.title} ${characterName || ""} ${actorData.name || ""} ${work.performance || ""}`.toLowerCase();

      enhancedWorks.push({
        work: {
          id: work.id,
          actor_id: work.actor_id,
          performance: work.performance,
          note: work.note,
          reviewed_status: work.reviewed_status,
          dubbing_projects: work.dubbing_projects,
        },
        media: compactMedia,
        data: {
          character: characterName,
          actor: actorData,
        },
        sortDate,
        searchText,
      });
    }

    // 4. Compute backdrop from the voice actor's most popular dubbed media,
    // falling back to their TMDB person credits only when no dubbed work has one.
    let backdropPath: string | null = null;
    try {
      const sorted = [...enhancedWorks].sort(
        (a, b) => (b.media.popularity || 0) - (a.media.popularity || 0),
      );
      const best = sorted.find((w) => w.media.backdrop_path);
      if (best) {
        backdropPath = best.media.backdrop_path || null;
      } else if (tmdbPersonId) {
        const personBackdrop = await fetchPersonBackdrop();
        backdropPath = personBackdrop?.backdropPath ?? null;
      }
    } catch (e) {
      console.error("Failed to compute voice actor backdrop:", e);
    }

    // 5. Wikipedia URL already resolved concurrently (null when TMDB ID exists)
    const potentialWikipediaUrl: string | null = await wikipediaPromise;

    return {
      voiceActor: { ...voiceActor, work: workItems },
      enhancedWorks,
      medias: Array.from(compactMediasMap.values()),
      potentialWikipediaUrl,
      backdropPath,
      /** True when the time budget ran out first: the missing titles are still being fetched. */
      pending,
    };
  }

  async getCharacterProfilePictures(
    contentType: "movie" | "tv",
    contentId: number,
    loadTmdbMedia: () => Promise<unknown>,
  ): Promise<{ characters: CharacterProfilePicture[]; tvdbId: number | null; degraded?: boolean }> {
    const cache = useCache();
    const normalizedLanguage = this.acceptLanguage
      ? (this.acceptLanguage.split(",")[0] || "en").trim()
      : "default";
    // Legacy entries may contain IDs inferred from title search, not explicit mappings.
    const cacheKey = buildCacheKey({
      provider: "tvdb",
      resource: "characters-mapped-by-tmdb-id",
      id: contentId,
      language: normalizedLanguage,
      params: { contentType, cast: "performers" },
    });

    try {
      const result = await cache.getOrFetch(
        MEDIA_TVDB_CHARACTERS_NAMESPACE,
        cacheKey,
        async (): Promise<TvdbCharactersResult> => {
          const tmdbMedia = await loadTmdbMedia();
          const tmdbData = isRecord(tmdbMedia) ? tmdbMedia : {};
          let tvdbId: number | null = null;
          const externalIds = isRecord(tmdbData.external_ids) ? tmdbData.external_ids : {};
          const providedId = externalIds.tvdb_id;
          if (providedId !== undefined && providedId !== null) {
            if (typeof providedId !== "number" && typeof providedId !== "string") {
              throw new Error("Invalid TMDB-provided TVDB ID");
            }
            const parsedId = Number(providedId);
            if (!Number.isSafeInteger(parsedId) || parsedId < 1) {
              throw new Error("Invalid TMDB-provided TVDB ID");
            }
            tvdbId = parsedId;
          }

          if (!tvdbId && typeof externalIds.wikidata_id === "string") {
            const wikidataId = externalIds.wikidata_id;
            const url = `https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=${wikidataId}&format=json`;
            const response = await fetch(url, {
              headers: { "User-Agent": WIKIPEDIA_USER_AGENT },
              signal: AbortSignal.timeout(2500),
              ...edgeCache(24 * 60 * 60),
            });
            if (!response.ok) throw new Error(`Wikidata request failed with ${response.status}`);
            const data: unknown = await response.json();
            if (!isRecord(readProperty(data, "claims"))) {
              throw new Error("Invalid Wikidata claims response");
            }
            const property = contentType === "movie" ? "P12196" : "P4835";
            const claimValue = readPath(
              data,
              "claims",
              property,
              "0",
              "mainsnak",
              "datavalue",
              "value",
            );
            if (claimValue !== undefined) {
              if (typeof claimValue !== "string" && typeof claimValue !== "number") {
                throw new Error("Invalid Wikidata TVDB ID");
              }
              const parsedId = Number(claimValue);
              if (!Number.isSafeInteger(parsedId) || parsedId < 1) {
                throw new Error("Invalid Wikidata TVDB ID");
              }
              tvdbId = parsedId;
            }
          }

          if (tvdbId) {
            const tvdbClient = new TVDBClient(cache);
            let characters: unknown[] = [];
            if (contentType === "movie") {
              const res = await tvdbClient.getMovieById(
                tvdbId,
                { meta: "translations", short: false },
                this.acceptLanguage,
              );
              const rawCharacters = readPath(res, "data", "characters");
              if (
                !isRecord(readProperty(res, "data")) ||
                (rawCharacters != null && !Array.isArray(rawCharacters))
              ) {
                throw new Error("Invalid TVDB character response");
              }
              characters = Array.isArray(rawCharacters) ? rawCharacters : [];
            } else {
              const res = await tvdbClient.getSeriesById(
                tvdbId,
                { short: false },
                this.acceptLanguage,
              );
              const rawCharacters = readPath(res, "data", "characters");
              if (
                !isRecord(readProperty(res, "data")) ||
                (rawCharacters != null && !Array.isArray(rawCharacters))
              ) {
                throw new Error("Invalid TVDB character response");
              }
              characters = Array.isArray(rawCharacters) ? rawCharacters : [];
            }

            const characterProfilePictures = characters.filter(isTvdbCharacter).map((character) => {
              const personName = readProperty(character, "personName");
              return {
                id: character.id,
                name: cleanCharacterName(character.name),
                image: character.image ?? "",
                tvdbPeopleId: character.peopleId ?? null,
                performer:
                  typeof personName === "string" ? personName.trim() || undefined : undefined,
                movieId: contentType === "movie" ? contentId : undefined,
                seriesId: contentType === "tv" ? contentId : undefined,
              };
            });

            const result: TvdbCharactersResult = { characters: characterProfilePictures, tvdbId };
            await cache.set(
              cacheKey,
              result,
              characterProfilePictures.length
                ? CHARACTER_IMAGE_POSITIVE_TTL
                : TVDB_CHARACTER_NEGATIVE_TTL,
            );
            return result;
          }

          const value: TvdbCharactersResult = { characters: [], tvdbId: null };
          await cache.set(cacheKey, value, TVDB_CHARACTER_NEGATIVE_TTL);
          return value;
        },
        // Coalesce and read here; persist only verified outcomes above, with a
        // shorter lifetime for no-match/empty records than successful portraits.
        { cachePolicy: "read-only" },
      );
      return result;
    } catch (e) {
      console.error(
        `Error fetching character profile pictures for ${contentType} ${contentId}:`,
        e,
      );
    }

    return { characters: [], tvdbId: null, degraded: true };
  }

  async getMediaWithVoiceActors(
    contentType: "movie" | "tv",
    contentId: number,
    options: {
      includeCollection?: boolean;
      includeCreditsCrew?: boolean;
      projection?: "media-page";
    } = {},
  ) {
    let media =
      contentType === "movie"
        ? await this.tmdbClient.getMediaWithCredits(contentType, contentId, this.acceptLanguage)
        : await this.tmdbClient.getMediaDetails(contentType, contentId, this.acceptLanguage);

    if (options.includeCreditsCrew === false && isRecord(media.credits)) {
      if (options.projection === "media-page" && contentType === "movie") {
        media = { ...media, credits: mediaPageMovieCredits(media.credits) };
      } else {
        const credits = { ...media.credits };
        delete credits.crew;
        media = { ...media, credits };
      }
    }

    let collection: Record<string, unknown> | null = null;
    const belongsToCollection = media.belongs_to_collection;
    const collectionId = isRecord(belongsToCollection) ? belongsToCollection.id : undefined;
    if (
      options.includeCollection !== false &&
      contentType === "movie" &&
      typeof collectionId === "number"
    ) {
      const collectionData = await this.tmdbClient.getCollection(collectionId);
      if (collectionData) {
        const parts = Array.isArray(collectionData.parts)
          ? collectionData.parts.filter(isRecord)
          : [];
        collection = {
          ...collectionData,
          backdrop_path:
            typeof collectionData.backdrop_path === "string" ? collectionData.backdrop_path : null,
          poster_path:
            typeof collectionData.poster_path === "string" ? collectionData.poster_path : null,
          parts: parts.map((part) => ({
            ...part,
            backdrop_path: typeof part.backdrop_path === "string" ? part.backdrop_path : null,
            poster_path: typeof part.poster_path === "string" ? part.poster_path : null,
          })),
        };
      }
    }

    const processedMedia = processMedia(media);

    return { media: processedMedia, collection };
  }

  async getMediaWithVoiceActorsExtended(
    contentType: "movie" | "tv" | "season" | "episode",
    id: number,
    seasonNumber?: number,
    episodeNumber?: number,
    options: { includeCredits?: boolean; projection?: "media-page" } = {},
  ) {
    let media;

    switch (contentType) {
      case "movie":
        media = await this.tmdbClient.getMediaWithCredits("movie", id, this.acceptLanguage);
        break;
      case "tv":
        media = await this.tmdbClient.getMediaWithCredits("tv", id, this.acceptLanguage);
        break;
      case "season":
        if (seasonNumber === undefined || seasonNumber === null || isNaN(seasonNumber)) {
          throw new Error("seasonNumber required");
        }
        media =
          options.includeCredits === false
            ? await this.tmdbClient.getSeason(id, seasonNumber, this.acceptLanguage)
            : await this.tmdbClient.getSeasonWithCredits(id, seasonNumber, this.acceptLanguage);
        break;
      case "episode":
        if (
          seasonNumber === undefined ||
          seasonNumber === null ||
          isNaN(seasonNumber) ||
          episodeNumber === undefined ||
          episodeNumber === null ||
          isNaN(episodeNumber)
        ) {
          throw new Error("seasonNumber and episodeNumber required");
        }
        media = await this.tmdbClient.getEpisodeWithCredits(
          id,
          seasonNumber,
          episodeNumber,
          this.acceptLanguage,
          { includeExternalIds: options.projection !== "media-page" },
        );
        if (options.projection === "media-page") {
          media = omitUnusedEpisodeFields(media);
        }
        break;
    }

    const mediaForProcessing =
      contentType === "season" && options.projection === "media-page"
        ? projectSeasonForMediaPage(media)
        : media;
    const processedMedia = processMedia(
      typeof mediaForProcessing === "object" ? mediaForProcessing : null,
    );
    return { media: processedMedia };
  }
}
