import { useSupabaseAdmin } from "../../../utils/db/client";
import { useIgdbClient, useTmdbClient, useTvdbClient } from "../../../utils";
import {
  isRecord,
  MEDIA_EMBED,
  MEDIA_FILTER_EMBED,
  mediaRefFilters,
  mediaRefFromEmbed,
  readPath,
  readProperty,
  selectTvdbCharacter,
} from "@app/shared-logic";
import { MediaService } from "../../../utils/services/media";
import { getDubbingProjects, getGamePageDubbingProjects } from "../../../utils/db/queries";
import { loadGameCharacterCatalog } from "../../../utils/game-characters";
import { formatGameDetailCastCards, resolveCharacterName } from "@app/shared-logic";
import {
  parseLocaleQuery,
  tmdbLanguage,
  tvdbCharacterUrl,
} from "../../../utils/character-identity";
import { findTmdbCastEntry } from "../../../utils/api-v1/movie-characters";
import { findTmdbCreditRole } from "../../../utils/api-v1/show-characters";
import { asString } from "../../../utils/narrow";

async function loadTvdbCharacter(id: number | null, language: string | undefined) {
  if (id === null) return null;
  try {
    const response = await useTvdbClient().getCharacterById(id, language);
    return isRecord(response) && isRecord(response.data) ? response.data : null;
  } catch {
    return null;
  }
}

/**
 * The DubbingBase role already registered for a TVDB character in one film or show (admins manage it from the
 * TVDB view), with the global character it is linked to.
 */
async function findRegisteredRole(
  supabase: ReturnType<typeof useSupabaseAdmin>,
  mediaType: "movie" | "tv",
  mediaId: number,
  tvdbCharacterId: number,
  locale: string | undefined,
) {
  const select = `id, updated_at, global:character_id(id, name, localized_names), ${MEDIA_FILTER_EMBED}`;
  const filters = mediaRefFilters(mediaType, mediaId);
  const found =
    mediaType === "tv"
      ? await filters
          .reduce(
            (query, [column, value]) => query.eq(column, value),
            supabase
              .from("show_characters")
              .select(select)
              .eq("tvdb_character_id", tvdbCharacterId),
          )
          .order("created_at")
          .limit(1)
          .maybeSingle()
      : await filters
          .reduce(
            (query, [column, value]) => query.eq(column, value),
            supabase
              .from("movie_characters")
              .select(select)
              .eq("tvdb_character_id", tvdbCharacterId),
          )
          .order("created_at")
          .limit(1)
          .maybeSingle();
  if (found.error) return null;
  const role = found.data;
  if (!role) return null;
  return {
    kind: mediaType === "tv" ? ("show" as const) : ("movie" as const),
    id: role.id,
    updatedAt: role.updated_at,
    globalCharacter: role.global
      ? { id: role.global.id, name: resolveCharacterName(role.global, locale) }
      : null,
  };
}

export default defineEventHandler(async (event) => {
  const source = getRouterParam(event, "source");
  const id = getRouterParam(event, "id");
  const supabase = useSupabaseAdmin(event);

  if (source === "tvdb") {
    const characterId = Number(id);
    const query = getQuery(event);
    const mediaType = query.mediaType;
    const mediaId = Number(query.mediaId);
    if (!Number.isSafeInteger(characterId) || characterId < 1) {
      throw createError({ statusCode: 404, statusMessage: "Character not found" });
    }
    if (
      (mediaType !== "movie" && mediaType !== "tv") ||
      !Number.isSafeInteger(mediaId) ||
      mediaId < 1
    ) {
      throw createError({ statusCode: 404, statusMessage: "Character appearance not found" });
    }

    const language = getHeader(event, "accept-language");
    const tmdbClient = useTmdbClient();
    const mediaService = new MediaService(tmdbClient, language);
    const { media } = await mediaService.getMediaWithVoiceActors(mediaType, mediaId, {
      includeCollection: false,
      includeCreditsCrew: false,
      projection: "media-page",
    });
    const [{ characters }, showCast] = await Promise.all([
      mediaService.getCharacterProfilePictures(mediaType, mediaId, async () => media),
      mediaType === "tv"
        ? tmdbClient
            .fetchMediaCredits("tv", mediaId, language)
            .then(({ cast }) => cast ?? [])
            .catch(() => [])
        : [],
    ]);
    const character = characters.find((candidate) => String(candidate.id) === id);
    if (!character) throw createError({ statusCode: 404, statusMessage: "Character not found" });

    const providerCharacter = await loadTvdbCharacter(characterId, language);
    const name =
      typeof providerCharacter?.name === "string" ? providerCharacter.name : character.name;
    const movieCast = readPath(media, "credits", "cast");
    const tmdbCast: unknown[] =
      mediaType === "tv" ? showCast : Array.isArray(movieCast) ? movieCast : [];
    const performers = new Map<number, { name: string | null; roles: Array<string | null> }>();
    for (const person of tmdbCast) {
      if (!isRecord(person) || typeof person.id !== "number") continue;
      const performer = performers.get(person.id) ?? {
        name: asString(person.name) ?? null,
        roles: [],
      };
      if (Array.isArray(person.roles)) {
        for (const role of person.roles) {
          performer.roles.push(asString(readProperty(role, "character")) ?? null);
        }
      } else {
        performer.roles.push(asString(person.character) ?? null);
      }
      performers.set(person.id, performer);
    }

    const matchesCharacter = (
      roleName: string | null,
      performer?: { name: string | null; roles: readonly (string | null)[] },
    ): boolean => {
      const singleRole = performer?.roles.length === 1;
      const name = roleName ?? (singleRole ? performer?.roles[0] : null);
      return Boolean(
        name &&
        selectTvdbCharacter(
          [name],
          characters,
          undefined,
          performer ? { name: performer.name, singleRole } : undefined,
        )?.id === id,
      );
    };
    const originalPerformers = [...performers].flatMap(([id, performer]) =>
      performer.roles.some((role) => matchesCharacter(role, performer))
        ? [{ id, name: performer.name }]
        : [],
    );
    const projects =
      matchesCharacter(character.name) || originalPerformers.length > 0
        ? await getDubbingProjects(mediaId, mediaType)
        : [];
    const credits = projects.flatMap((project) =>
      (project.works ?? [])
        .filter((work) =>
          matchesCharacter(
            work.character_name,
            work.actor_id == null ? undefined : performers.get(Number(work.actor_id)),
          ),
        )
        .map((work) => ({ project, work })),
    );
    const role = await findRegisteredRole(
      supabase,
      mediaType,
      mediaId,
      characterId,
      parseLocaleQuery(query.locale),
    );
    const mediaTitle = isRecord(media)
      ? typeof media.title === "string"
        ? media.title
        : typeof media.name === "string"
          ? media.name
          : null
      : null;
    return {
      source: "tvdb" as const,
      id: characterId,
      name,
      image:
        typeof providerCharacter?.image === "string" ? providerCharacter.image : character.image,
      description:
        typeof providerCharacter?.overview === "string" ? providerCharacter.overview : null,
      externalUrl: `https://thetvdb.com/characters/${characterId}`,
      role,
      gameId: null,
      igdbCharacterId: null,
      appearances: [
        {
          project: {
            id: mediaId,
            language: null,
            content_id: mediaId,
            content_type: mediaType,
            title: mediaTitle,
            studio_data: null,
          },
          originalPerformers,
          credits: credits.map(({ project, work }) => ({
            id: work.id,
            language: project.language,
            studio: project.studio_data?.name ?? null,
            voiceActor: work.voice_actor,
            performance: work.performance,
            note: work.note,
          })),
        },
      ],
    };
  }

  if (source === "game") {
    if (
      !id ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
    ) {
      throw createError({ statusCode: 404, statusMessage: "Character not found" });
    }
    const { data: character, error } = await supabase
      .from("game_characters")
      .select(
        `id, name, igdb_character_id, updated_at, global:character_id(id, name, localized_names), ${MEDIA_EMBED}`,
      )
      .eq("id", id)
      .maybeSingle();
    if (error)
      throw createError({ statusCode: 500, statusMessage: "Character could not be loaded" });
    if (!character) throw createError({ statusCode: 404, statusMessage: "Character not found" });
    const igdbGameId = mediaRefFromEmbed(character.media)?.contentId;
    if (igdbGameId === undefined) {
      throw createError({ statusCode: 500, statusMessage: "Character could not be loaded" });
    }

    const characterCatalog = await loadGameCharacterCatalog(event, igdbGameId, () =>
      useIgdbClient().getGameCharacters(igdbGameId),
    );
    const gameProjects = await getGamePageDubbingProjects(igdbGameId);
    const localCharacter = characterCatalog.characters.find(
      (entry) => entry.game_character_id === character.id,
    );
    const localCharacterKey = localCharacter
      ? String(localCharacter.id ?? localCharacter.stable_id ?? localCharacter.game_character_id)
      : null;
    const scopedProjects = gameProjects.map((project) => ({
      project,
      cards: localCharacter
        ? formatGameDetailCastCards([localCharacter], project).filter(
            (card) =>
              card.work_id !== undefined &&
              localCharacterKey !== null &&
              String(card.id).startsWith(`${localCharacterKey}-`),
          )
        : [],
    }));
    return {
      source: "game" as const,
      id: character.id,
      name: character.name,
      image: localCharacter?.mug_shot?.image_id,
      description: localCharacter?.description ?? null,
      externalUrl: null,
      gameId: igdbGameId,
      igdbCharacterId: character.igdb_character_id,
      updatedAt: character.updated_at,
      globalCharacter: character.global
        ? {
            id: character.global.id,
            name: resolveCharacterName(character.global, parseLocaleQuery(getQuery(event).locale)),
          }
        : null,
      appearances: scopedProjects.flatMap(({ project, cards }) =>
        cards.map((card) => ({
          project: {
            id: project.id,
            language: project.language,
            content_id: igdbGameId,
            content_type: "video_game",
            title: null,
            studio_data: project.studio_data,
          },
          originalPerformers: [],
          credits: project.works
            .filter((work) => work.id === card.work_id)
            .map((work) => ({
              id: work.id,
              language: project.language,
              studio: project.studio_data?.name ?? null,
              voiceActor: work.voice_actor,
              performance: work.performance,
              note: work.note,
            })),
        })),
      ),
    };
  }

  if (source === "movie") {
    if (
      !id ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
    ) {
      throw createError({ statusCode: 404, statusMessage: "Character not found" });
    }
    const { data: role, error } = await supabase
      .from("movie_characters")
      .select(
        `id, name, tmdb_cast_id, tvdb_character_id, updated_at, global:character_id(id, name, localized_names), ${MEDIA_EMBED}`,
      )
      .eq("id", id)
      .maybeSingle();
    if (error)
      throw createError({ statusCode: 500, statusMessage: "Character could not be loaded" });
    if (!role) throw createError({ statusCode: 404, statusMessage: "Character not found" });
    const movieId = mediaRefFromEmbed(role.media)?.contentId;
    if (movieId === undefined) {
      throw createError({ statusCode: 500, statusMessage: "Character could not be loaded" });
    }

    // The credits are DubbingBase data; TMDB only adds the film title and the original performer,
    // so a TMDB outage cannot remove a credit.
    const [projects, provider, tvdbCharacter] = await Promise.all([
      getDubbingProjects(movieId, "movie"),
      loadMovieRoleProvider(
        movieId,
        role.tmdb_cast_id,
        tmdbLanguage(parseLocaleQuery(getQuery(event).locale)),
      ),
      loadTvdbCharacter(role.tvdb_character_id, getHeader(event, "accept-language")),
    ]);
    return {
      source: "movie" as const,
      id: role.id,
      name: role.name,
      image: asString(tvdbCharacter?.image) ?? null,
      description: asString(tvdbCharacter?.overview) ?? null,
      externalUrl: tvdbCharacterUrl(role.tvdb_character_id),
      gameId: null,
      movieId,
      igdbCharacterId: null,
      tvdbCharacterId: role.tvdb_character_id,
      updatedAt: role.updated_at,
      globalCharacter: role.global
        ? {
            id: role.global.id,
            name: resolveCharacterName(role.global, parseLocaleQuery(getQuery(event).locale)),
          }
        : null,
      appearances: projects.flatMap((project) => {
        const credits = (project.works ?? []).filter((work) => work.movie_character_id === role.id);
        if (credits.length === 0) return [];
        return [
          {
            project: {
              id: project.id,
              language: project.language,
              content_id: movieId,
              content_type: "movie",
              title: provider.title,
              studio_data: project.studio_data,
            },
            originalPerformers: provider.performer ? [provider.performer] : [],
            credits: credits.map((work) => ({
              id: work.id,
              language: project.language,
              studio: project.studio_data?.name ?? null,
              voiceActor: work.voice_actor,
              performance: work.performance,
              note: work.note,
            })),
          },
        ];
      }),
    };
  }

  if (source === "show") {
    if (
      !id ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
    ) {
      throw createError({ statusCode: 404, statusMessage: "Character not found" });
    }
    const { data: role, error } = await supabase
      .from("show_characters")
      .select(
        `id, name, tmdb_credit_id, tvdb_character_id, updated_at, global:character_id(id, name, localized_names), ${MEDIA_EMBED}`,
      )
      .eq("id", id)
      .maybeSingle();
    if (error)
      throw createError({ statusCode: 500, statusMessage: "Character could not be loaded" });
    if (!role) throw createError({ statusCode: 404, statusMessage: "Character not found" });
    const showId = mediaRefFromEmbed(role.media)?.contentId;
    if (showId === undefined) {
      throw createError({ statusCode: 500, statusMessage: "Character could not be loaded" });
    }

    // The credits are DubbingBase data; TMDB only adds the show title and the original performer,
    // so a TMDB outage cannot remove a credit.
    const [projects, provider, tvdbCharacter] = await Promise.all([
      getDubbingProjects(showId, "tv"),
      loadShowRoleProvider(
        showId,
        role.tmdb_credit_id,
        tmdbLanguage(parseLocaleQuery(getQuery(event).locale)),
      ),
      loadTvdbCharacter(role.tvdb_character_id, getHeader(event, "accept-language")),
    ]);
    return {
      source: "show" as const,
      id: role.id,
      name: role.name,
      image: asString(tvdbCharacter?.image) ?? null,
      description: asString(tvdbCharacter?.overview) ?? null,
      externalUrl: tvdbCharacterUrl(role.tvdb_character_id),
      gameId: null,
      showId,
      igdbCharacterId: null,
      tvdbCharacterId: role.tvdb_character_id,
      updatedAt: role.updated_at,
      globalCharacter: role.global
        ? {
            id: role.global.id,
            name: resolveCharacterName(role.global, parseLocaleQuery(getQuery(event).locale)),
          }
        : null,
      appearances: projects.flatMap((project) => {
        const credits = (project.works ?? []).filter((work) => work.show_character_id === role.id);
        if (credits.length === 0) return [];
        return [
          {
            project: {
              id: project.id,
              language: project.language,
              content_id: showId,
              content_type: "tv",
              title: provider.title,
              studio_data: project.studio_data,
            },
            originalPerformers: provider.performer ? [provider.performer] : [],
            credits: credits.map((work) => ({
              id: work.id,
              language: project.language,
              studio: project.studio_data?.name ?? null,
              voiceActor: work.voice_actor,
              performance: work.performance,
              note: work.note,
            })),
          },
        ];
      }),
    };
  }

  throw createError({ statusCode: 404, statusMessage: "Character not found" });
});

/** The film's title and the original performer of a cast entry; empty when TMDB is unavailable. */
async function loadMovieRoleProvider(
  movieId: number,
  tmdbCastId: number | null,
  language: string | undefined,
): Promise<{ title: string | null; performer: { id: number; name: string | null } | null }> {
  const tmdb = useTmdbClient();
  const [summary, credits] = await Promise.all([
    tmdb.fetchMediaSummary(movieId, "movie", language).catch(() => null),
    tmdbCastId === null
      ? null
      : tmdb.fetchMediaCredits("movie", movieId, "en-US").catch(() => null),
  ]);
  const entry = credits === null ? null : findTmdbCastEntry(credits, tmdbCastId ?? 0);
  return {
    title: asString(readProperty(summary, "title")) || null,
    performer: entry ? { id: entry.personId, name: entry.personName || null } : null,
  };
}

/** The show's title and the original performer of a credit; empty when TMDB is unavailable. */
async function loadShowRoleProvider(
  showId: number,
  tmdbCreditId: string | null,
  language: string | undefined,
): Promise<{ title: string | null; performer: { id: number; name: string | null } | null }> {
  const tmdb = useTmdbClient();
  const [summary, credits] = await Promise.all([
    tmdb.fetchMediaSummary(showId, "tv", language).catch(() => null),
    tmdbCreditId === null ? null : tmdb.fetchMediaCredits("tv", showId, "en-US").catch(() => null),
  ]);
  const entry =
    credits === null || tmdbCreditId === null ? null : findTmdbCreditRole(credits, tmdbCreditId);
  return {
    title: asString(readProperty(summary, "name")) || null,
    performer: entry ? { id: entry.personId, name: entry.personName || null } : null,
  };
}
