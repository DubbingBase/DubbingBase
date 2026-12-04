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
import type { OgCard } from "./card";
import { fetchImageDataUri, storageHosts } from "./images";
import type { OgTarget } from "./target";

const POSTER_CANDIDATES = 6;
const MAX_POSTERS = 4;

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
  if (error) return [];
  return languageNames(
    data.map((project) => project.language),
    locale,
  );
}

/** Posters of a few productions: provider lookups are cached upstream, failures are skipped. */
async function productionPosters(
  productions: ReadonlyArray<{ kind: MediaKind; contentId: number }>,
  locale: string,
): Promise<string[]> {
  const tmdb = useTmdbClient();
  const igdb = useIgdbClient();
  const language = tmdbLanguage(locale);
  const urls = await Promise.all(
    productions.slice(0, POSTER_CANDIDATES).map(async ({ kind, contentId }) => {
      try {
        if (kind === "movie" || kind === "tv") {
          const details = await tmdb.fetchMediaSummary(contentId, kind, language);
          return resolveMediaImage(readString(details, "poster_path"), { tmdbSize: "w185" });
        }
        if (kind === "video_game") {
          const game = await igdb.getGame(contentId, true);
          return resolveMediaImage(game?.cover?.image_id ? `igdb:${game.cover.image_id}` : null, {
            igdbSize: "cover_big",
          });
        }
      } catch {
        // A production without a poster is left out.
      }
      return null;
    }),
  );
  const posters = await Promise.all(urls.map((url) => fetchImageDataUri(url)));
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

  const name =
    data.voice_actor_name?.trim() || `${data.firstname} ${data.lastname}`.trim() || "DubbingBase";
  const supabaseUrl = asString(useRuntimeConfig().supabaseUrl);
  const portraitUrl = resolveMediaImage(data.profile_picture, {
    storageBase: supabaseUrl ?? "",
    storageBucket: VOICE_ACTOR_IMAGE_BUCKET,
  });

  // Newest credits first, one poster per production.
  const works = [...data.work].sort((left, right) =>
    (right.created_at ?? "").localeCompare(left.created_at ?? ""),
  );
  const seen = new Set<string>();
  const productions: Array<{ kind: MediaKind; contentId: number }> = [];
  for (const work of works) {
    const ref = mediaRefFromEmbed(work.dubbing_projects?.media);
    if (!ref || seen.has(`${ref.contentType}:${ref.contentId}`)) continue;
    seen.add(`${ref.contentType}:${ref.contentId}`);
    productions.push({ kind: ref.contentType, contentId: ref.contentId });
  }

  const [portrait, posters] = await Promise.all([
    fetchImageDataUri(portraitUrl, storageHosts(supabaseUrl)),
    productionPosters(productions, locale),
  ]);

  return {
    kind: "person",
    locale,
    personKind: "voice-actor",
    name,
    nationality: data.nationality?.trim() || null,
    portrait,
    roleCount: data.work.length,
    languages: languageNames(
      data.work.flatMap((work) => (work.dubbing_projects ? [work.dubbing_projects.language] : [])),
      locale,
    ),
    posters,
  };
}

async function actorCard(id: number, locale: string): Promise<OgCard | null> {
  let person;
  try {
    person = await withMediaServiceTimeout(
      () => useTmdbClient().get(`person/${id}`, undefined, tmdbLanguage(locale)),
      "TMDB person",
    );
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  const { data } = await useSupabaseAdmin()
    .from("work")
    .select("dubbing_projects(language)")
    .eq("actor_id", id)
    .limit(500);
  const portrait = await fetchImageDataUri(
    resolveMediaImage(readString(person, "profile_path"), { tmdbSize: "w500" }),
  );
  return {
    kind: "person",
    locale,
    personKind: "actor",
    name: readString(person, "name") ?? "DubbingBase",
    nationality: readString(person, "place_of_birth")?.split(",").at(-1)?.trim() ?? null,
    portrait,
    roleCount: null,
    languages: languageNames(
      (data ?? []).flatMap((work) =>
        work.dubbing_projects ? [work.dubbing_projects.language] : [],
      ),
      locale,
    ),
    posters: [],
  };
}

async function tmdbShow(id: number, locale: string) {
  try {
    return await withMediaServiceTimeout(
      () => useTmdbClient().fetchMediaSummary(id, "tv", tmdbLanguage(locale)),
      "TMDB show",
    );
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

async function movieOrShowCard(
  target: Extract<OgTarget, { type: "movie" | "show" }>,
  locale: string,
): Promise<OgCard | null> {
  const tmdbKind = target.type === "movie" ? "movie" : "tv";
  let details;
  try {
    details = await withMediaServiceTimeout(
      () => useTmdbClient().fetchMediaSummary(target.id, tmdbKind, tmdbLanguage(locale)),
      "TMDB media",
    );
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  const [poster, backdrop, languages] = await Promise.all([
    fetchImageDataUri(resolveMediaImage(readString(details, "poster_path"), { tmdbSize: "w500" })),
    fetchImageDataUri(
      resolveMediaImage(readString(details, "backdrop_path"), { tmdbSize: "w780" }),
    ),
    mediaDubbingLanguages(tmdbKind, target.id, locale),
  ]);
  return {
    kind: "media",
    locale,
    mediaKind: target.type === "movie" ? "movie" : "series",
    title: readString(details, "title") ?? readString(details, "name") ?? "DubbingBase",
    subtitle: readYear(details, target.type === "movie" ? "release_date" : "first_air_date"),
    poster,
    backdrop,
    languages,
  };
}

async function seasonOrEpisodeCard(
  target: Extract<OgTarget, { type: "season" | "episode" }>,
  locale: string,
): Promise<OgCard | null> {
  const tmdb = useTmdbClient();
  const language = tmdbLanguage(locale);
  const show = await tmdbShow(target.id, locale);
  if (!show) return null;
  let part;
  try {
    part = await withMediaServiceTimeout(
      () =>
        target.type === "season"
          ? tmdb.getSeason(target.id, target.season, language)
          : tmdb.get(
              `tv/${target.id}/season/${target.season}/episode/${target.episode}`,
              undefined,
              language,
            ),
      "TMDB season",
    );
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }

  const showName = readString(show, "name") ?? "DubbingBase";
  const showPoster = readString(show, "poster_path");
  const showBackdrop = readString(show, "backdrop_path");
  // A season has its own poster; an episode keeps the show's and shows its still as backdrop.
  const posterPath =
    target.type === "season" ? (readString(part, "poster_path") ?? showPoster) : showPoster;
  const backdropPath =
    target.type === "episode" ? (readString(part, "still_path") ?? showBackdrop) : showBackdrop;
  const [poster, backdrop, languages] = await Promise.all([
    fetchImageDataUri(resolveMediaImage(posterPath, { tmdbSize: "w500" })),
    fetchImageDataUri(resolveMediaImage(backdropPath, { tmdbSize: "w780" })),
    mediaDubbingLanguages("tv", target.id, locale),
  ]);

  if (target.type === "season") {
    const seasonName = readString(part, "name") ?? `Season ${target.season}`;
    const year = readYear(part, "air_date");
    return {
      kind: "media",
      locale,
      mediaKind: "season",
      title: showName,
      subtitle: year ? `${seasonName} · ${year}` : seasonName,
      poster,
      backdrop,
      languages,
    };
  }
  return {
    kind: "media",
    locale,
    mediaKind: "episode",
    title: readString(part, "name") ?? `${showName} S${target.season}E${target.episode}`,
    subtitle: `${showName} · S${target.season} E${target.episode}`,
    poster,
    backdrop,
    languages,
  };
}

async function gameCard(id: number, locale: string): Promise<OgCard | null> {
  const game = await withMediaServiceTimeout(() => useIgdbClient().getGame(id, true), "IGDB game");
  if (!game) return null;
  const coverId = game.cover?.image_id;
  const artworkId = game.artworks?.[0]?.image_id ?? game.screenshots?.[0]?.image_id;
  const [poster, backdrop, languages] = await Promise.all([
    fetchImageDataUri(
      resolveMediaImage(coverId ? `igdb:${coverId}` : null, { igdbSize: "cover_big" }),
    ),
    fetchImageDataUri(
      resolveMediaImage(artworkId ? `igdb:${artworkId}` : null, { igdbSize: "screenshot_huge" }),
    ),
    mediaDubbingLanguages("video_game", id, locale),
  ]);
  const released = game.first_release_date
    ? new Date(game.first_release_date * 1000).getUTCFullYear().toString()
    : null;
  return {
    kind: "media",
    locale,
    mediaKind: "game",
    title: game.name,
    subtitle: released,
    poster,
    backdrop,
    languages,
  };
}

/**
 * Collects what the card for `target` shows. Returns null when the record does not exist; throws
 * when a database or provider call fails, so that failure is never cached as a missing page.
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
