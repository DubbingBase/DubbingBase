import {
  APP_LOCALES,
  VOICE_ACTOR_IMAGE_BUCKET,
  displayDubbingLanguage,
  eqMediaRef,
  mediaRefFromEmbed,
  readProperty,
  resolveMediaImage,
  type MediaKind,
} from "@app/shared-logic";
import { useIgdbClient, useTmdbClient } from "../utils/index";
import { useSupabaseAdmin } from "../utils/db/client";
import { withMediaServiceTimeout } from "../utils/media-request";
import { asString } from "../utils/narrow";
import { entityCard, type OgCard, type OgEntityCard } from "./card";
import { createImageLoader, storageHosts, type ImageLoader } from "./images";
import type { OgTarget } from "./target";

const POSTER_CANDIDATES = 6;
const MAX_POSTERS = 4;
const MAX_WORK_ROWS = 1000;
/**
 * The PNG carries every pixel of these photos, and some crawlers (WhatsApp) drop previews of
 * more than a few hundred KB. The poster is shown at about its own size; the backdrop sits under
 * a dark scrim, where upscaling a small image reads as a soft blur and costs a fraction of the bytes.
 */
const IMAGE_SIZES = { poster: "w342", backdrop: "w300" } as const;

function tmdbLanguage(locale: string): string {
  return APP_LOCALES.find((candidate) => candidate.code === locale)?.language ?? "en-US";
}

function readString(source: unknown, key: string): string | null {
  const value = asString(readProperty(source, key))?.trim();
  return value ? value : null;
}

function readYear(source: unknown, key: string): string | null {
  return /^\d{4}/.exec(readString(source, key) ?? "")?.[0] ?? null;
}

function isNotFound(error: unknown): boolean {
  return readProperty(error, "statusCode") === 404;
}

/** A TMDB lookup that reports a missing record as null and lets every other failure through. */
async function tmdbLookup(
  request: () => Promise<Record<string, unknown>>,
  dependency: string,
): Promise<Record<string, unknown> | null> {
  try {
    return await withMediaServiceTimeout(request, dependency);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** Languages most credited first, one entry per language (fr-FR and fr-CA both read "French"). */
function languageNames(codes: readonly string[], locale: string): string[] {
  const counts = new Map<string, number>();
  for (const code of codes) {
    const base = code.split("-")[0];
    if (base) counts.set(base, (counts.get(base) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([base]) => displayDubbingLanguage(base, locale));
}

async function mediaDubbingLanguages(
  kind: MediaKind,
  contentId: number,
  locale: string,
): Promise<string[]> {
  const { data, error } = await eqMediaRef(
    useSupabaseAdmin()
      .from("dubbing_projects")
      .select("language, media:media_id!inner(id,kind,content_id)"),
    kind,
    contentId,
  );
  // The card is only as complete as this lookup: without it the languages row would be wrong.
  if (error) throw error;
  return languageNames(
    data.map((project) => project.language),
    locale,
  );
}

interface WorkRow {
  created_at: string | null;
  dubbing_projects: {
    language: string;
    media: { id: number; kind: string; content_id: number } | null;
  } | null;
}

/** What a person's credits say about them, the same way for voice actors and actors. */
function summariseWorks(works: readonly WorkRow[], locale: string) {
  const newestFirst = [...works].sort((left, right) =>
    (right.created_at ?? "").localeCompare(left.created_at ?? ""),
  );
  const seen = new Set<string>();
  const productions: Array<{ kind: MediaKind; contentId: number }> = [];
  for (const work of newestFirst) {
    const ref = mediaRefFromEmbed(work.dubbing_projects?.media);
    if (!ref || seen.has(`${ref.contentType}:${ref.contentId}`)) continue;
    seen.add(`${ref.contentType}:${ref.contentId}`);
    productions.push({ kind: ref.contentType, contentId: ref.contentId });
  }
  return {
    languages: languageNames(
      works.flatMap((work) => (work.dubbing_projects ? [work.dubbing_projects.language] : [])),
      locale,
    ),
    productions,
  };
}

/** Posters of a few productions: provider lookups are cached upstream, failures are skipped. */
async function productionPosters(
  productions: ReadonlyArray<{ kind: MediaKind; contentId: number }>,
  locale: string,
  images: ImageLoader,
): Promise<string[]> {
  const tmdb = useTmdbClient();
  const igdb = useIgdbClient();
  const language = tmdbLanguage(locale);
  const posters = await Promise.all(
    productions.slice(0, POSTER_CANDIDATES).map(async ({ kind, contentId }) => {
      try {
        if (kind === "movie" || kind === "tv") {
          const details = await tmdb.fetchMediaSummary(contentId, kind, language);
          return images.load(
            resolveMediaImage(readString(details, "poster_path"), { tmdbSize: "w185" }),
          );
        }
        if (kind === "video_game") {
          const game = await igdb.getGame(contentId, true);
          return images.load(
            resolveMediaImage(game?.cover?.image_id ? `igdb:${game.cover.image_id}` : null, {
              igdbSize: "cover_big",
            }),
          );
        }
      } catch {
        images.markFailed();
      }
      return null;
    }),
  );
  return posters.filter((poster): poster is string => poster !== null).slice(0, MAX_POSTERS);
}

async function voiceActorCard(id: number, locale: string): Promise<OgCard | null> {
  const { data, error } = await useSupabaseAdmin()
    .from("voice_actors")
    .select(
      "firstname, lastname, voice_actor_name, profile_picture, nationality, work(created_at, dubbing_projects(language, media:media_id(id,kind,content_id)))",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const supabaseUrl = asString(useRuntimeConfig().supabaseUrl);
  const images = createImageLoader(storageHosts(supabaseUrl));
  const { languages, productions } = summariseWorks(data.work, locale);
  const [image, strip] = await Promise.all([
    images.load(
      resolveMediaImage(data.profile_picture, {
        storageBase: supabaseUrl ?? "",
        storageBucket: VOICE_ACTOR_IMAGE_BUCKET,
      }),
    ),
    productionPosters(productions, locale, images),
  ]);

  return entityCard({
    locale,
    subject: "voice-actor",
    title:
      data.voice_actor_name?.trim() || `${data.firstname} ${data.lastname}`.trim() || "DubbingBase",
    subtitle: data.nationality?.trim() || null,
    image,
    roleCount: data.work.length,
    languages,
    strip,
    complete: !images.failed,
  });
}

async function actorCard(id: number, locale: string): Promise<OgCard | null> {
  const [person, works] = await Promise.all([
    tmdbLookup(
      () => useTmdbClient().get(`person/${id}`, undefined, tmdbLanguage(locale)),
      "TMDB person",
    ),
    useSupabaseAdmin()
      .from("work")
      .select("created_at, dubbing_projects(language, media:media_id(id,kind,content_id))", {
        count: "exact",
      })
      .eq("actor_id", id)
      .limit(MAX_WORK_ROWS),
  ]);
  if (!person) return null;
  const { data, count, error } = works;
  if (error) throw error;

  const images = createImageLoader();
  const { languages, productions } = summariseWorks(data, locale);
  const [image, strip] = await Promise.all([
    images.load(
      resolveMediaImage(readString(person, "profile_path"), { tmdbSize: IMAGE_SIZES.poster }),
    ),
    productionPosters(productions, locale, images),
  ]);
  return entityCard({
    locale,
    subject: "actor",
    title: readString(person, "name") ?? "DubbingBase",
    image,
    roleCount: count ?? data.length,
    languages,
    strip,
    complete: !images.failed,
  });
}

/**
 * The poster, backdrop and languages every production card (movie, show, season, episode) has.
 * `languages` is already running: it only needs the ids, so it overlaps the provider lookup.
 */
async function productionImages(
  images: ImageLoader,
  paths: { poster: string | null; backdrop: string | null },
  languages: Promise<string[]>,
): Promise<Pick<OgEntityCard, "image" | "backdrop" | "languages">> {
  const [image, backdrop, resolved] = await Promise.all([
    images.load(resolveMediaImage(paths.poster, { tmdbSize: IMAGE_SIZES.poster })),
    images.load(resolveMediaImage(paths.backdrop, { tmdbSize: IMAGE_SIZES.backdrop })),
    languages,
  ]);
  return { image, backdrop, languages: resolved };
}

/**
 * Starts a lookup now and lets the caller await it later. A rejection nobody has awaited yet (the
 * record turned out not to exist, so the card is abandoned) must not surface as unhandled.
 */
function startEarly<T>(request: Promise<T>): Promise<T> {
  request.catch(() => undefined);
  return request;
}

async function movieOrShowCard(
  target: Extract<OgTarget, { type: "movie" } | { type: "show" }>,
  locale: string,
): Promise<OgCard | null> {
  const tmdbKind = target.type === "movie" ? "movie" : "tv";
  const languages = startEarly(mediaDubbingLanguages(tmdbKind, target.id, locale));
  const details = await tmdbLookup(
    () => useTmdbClient().fetchMediaSummary(target.id, tmdbKind, tmdbLanguage(locale)),
    "TMDB media",
  );
  if (!details) return null;
  const images = createImageLoader();
  return entityCard({
    locale,
    subject: target.type === "movie" ? "movie" : "series",
    title: readString(details, "title") ?? readString(details, "name") ?? "DubbingBase",
    subtitle: readYear(details, target.type === "movie" ? "release_date" : "first_air_date"),
    ...(await productionImages(
      images,
      {
        poster: readString(details, "poster_path"),
        backdrop: readString(details, "backdrop_path"),
      },
      languages,
    )),
    complete: !images.failed,
  });
}

async function seasonOrEpisodeCard(
  target: Extract<OgTarget, { type: "season" } | { type: "episode" }>,
  locale: string,
): Promise<OgCard | null> {
  const tmdb = useTmdbClient();
  const language = tmdbLanguage(locale);
  const languages = startEarly(mediaDubbingLanguages("tv", target.id, locale));
  // The show and its season (or episode) do not depend on each other.
  const [show, part] = await Promise.all([
    tmdbLookup(() => tmdb.fetchMediaSummary(target.id, "tv", language), "TMDB show"),
    tmdbLookup(
      () =>
        target.type === "season"
          ? tmdb.getSeason(target.id, target.season, language)
          : tmdb.get(
              `tv/${target.id}/season/${target.season}/episode/${target.episode}`,
              undefined,
              language,
            ),
      "TMDB season",
    ),
  ]);
  if (!show || !part) return null;

  const showName = readString(show, "name") ?? "DubbingBase";
  const showPoster = readString(show, "poster_path");
  const showBackdrop = readString(show, "backdrop_path");
  const images = createImageLoader();
  // A season has its own poster; an episode keeps the show's and uses its still as backdrop.
  const shown = await productionImages(
    images,
    target.type === "season"
      ? { poster: readString(part, "poster_path") ?? showPoster, backdrop: showBackdrop }
      : { poster: showPoster, backdrop: readString(part, "still_path") ?? showBackdrop },
    languages,
  );

  if (target.type === "season") {
    const seasonName = readString(part, "name") ?? `Season ${target.season}`;
    const year = readYear(part, "air_date");
    return entityCard({
      locale,
      subject: "season",
      title: showName,
      subtitle: year ? `${seasonName} · ${year}` : seasonName,
      ...shown,
      complete: !images.failed,
    });
  }
  return entityCard({
    locale,
    subject: "episode",
    title: readString(part, "name") ?? `${showName} S${target.season}E${target.episode}`,
    subtitle: `${showName} · S${target.season} E${target.episode}`,
    ...shown,
    complete: !images.failed,
  });
}

async function gameCard(id: number, locale: string): Promise<OgCard | null> {
  const languages = startEarly(mediaDubbingLanguages("video_game", id, locale));
  const game = await withMediaServiceTimeout(() => useIgdbClient().getGame(id, true), "IGDB game");
  if (!game) return null;
  const images = createImageLoader();
  const coverId = game.cover?.image_id;
  // Screenshots show the game; the first artwork is often just the logo.
  const artworkId = game.screenshots?.[0]?.image_id ?? game.artworks?.[0]?.image_id;
  const [image, backdrop, resolvedLanguages] = await Promise.all([
    images.load(resolveMediaImage(coverId ? `igdb:${coverId}` : null, { igdbSize: "cover_big" })),
    images.load(
      resolveMediaImage(artworkId ? `igdb:${artworkId}` : null, { igdbSize: "screenshot_med" }),
    ),
    languages,
  ]);
  return entityCard({
    locale,
    subject: "game",
    title: game.name,
    subtitle: game.first_release_date
      ? new Date(game.first_release_date * 1000).getUTCFullYear().toString()
      : null,
    image,
    backdrop,
    languages: resolvedLanguages,
    complete: !images.failed,
  });
}

/**
 * Collects what the card for `target` shows. Returns null when the record does not exist; throws
 * when a database or provider call that decides the card's content fails, so that failure is never
 * cached as a missing page.
 */
export async function loadOgCard(target: OgTarget, locale: string): Promise<OgCard | null> {
  switch (target.type) {
    case "home":
      return { kind: "home", locale };
    case "voice-actor":
      return voiceActorCard(target.id, locale);
    case "actor":
      return actorCard(target.id, locale);
    case "movie":
    case "show":
      return movieOrShowCard(target, locale);
    case "season":
    case "episode":
      return seasonOrEpisodeCard(target, locale);
    case "game":
      return gameCard(target.id, locale);
  }
}
