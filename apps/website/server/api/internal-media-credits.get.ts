import { useIgdbClient, useTmdbClient } from "../utils";
import { loadGameCharacterCatalog } from "../utils/game-characters";
import { useSupabaseAdmin } from "../utils/db/client";
import {
  DEFAULT_LANGUAGE,
  eqMediaRef,
  isRecord,
  MEDIA_FILTER_EMBED,
  resolveLocaleLanguage,
} from "@app/shared-logic";
export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const mediaType = String(query.media_type ?? "");
  const mediaId = Number(query.media_id);

  if (!mediaType || !mediaId || Number.isNaN(mediaId)) {
    throw createError({
      statusCode: 400,
      message: "media_type and media_id are required",
    });
  }

  if (mediaType === "movie" || mediaType === "tv") {
    const acceptLanguage = getRequestHeader(event, "accept-language")?.split(",")[0]?.split(";")[0];
    const language = resolveLocaleLanguage(acceptLanguage) ?? DEFAULT_LANGUAGE;
    const data = await useTmdbClient().fetchMediaCredits(mediaType, mediaId, language);
    const cast = data.cast ?? [];
    if (mediaType === "tv") {
      // A show's cast entry whose only credit already has a role gives that role to the credit being
      // linked; an entry with several characters links as the plain TMDB actor.
      const { data: showRoles, error: showError } = await eqMediaRef(
        useSupabaseAdmin(event)
          .from("show_characters")
          .select(`id, tmdb_credit_id, ${MEDIA_FILTER_EMBED}`)
          .not("tmdb_credit_id", "is", null),
        "tv",
        mediaId,
      );
      if (showError) {
        console.error("Failed to load the show roles of a cast", { code: showError.code });
        return { cast };
      }
      const roleByCreditId = new Map(showRoles.map((role) => [role.tmdb_credit_id, role.id]));
      return {
        cast: cast.map((member: unknown) => {
          const credits: unknown[] =
            isRecord(member) && Array.isArray(member.roles) ? member.roles : [];
          const [only] = credits;
          const creditId = credits.length === 1 && isRecord(only) ? only.credit_id : undefined;
          const roleId = typeof creditId === "string" ? roleByCreditId.get(creditId) : undefined;
          return isRecord(member) && roleId !== undefined
            ? { ...member, show_character_id: roleId }
            : member;
        }),
      };
    }

    // A film's cast entry that already has a role gives that role to the credit being linked,
    // like a game's local character does; an entry without one links as the plain TMDB actor.
    const { data: roles, error } = await eqMediaRef(
      useSupabaseAdmin(event)
        .from("movie_characters")
        .select(`id, tmdb_cast_id, ${MEDIA_FILTER_EMBED}`)
        .not("tmdb_cast_id", "is", null),
      "movie",
      mediaId,
    );
    if (error) {
      console.error("Failed to load the movie roles of a cast", { code: error.code });
      return { cast };
    }
    const roleByCastId = new Map(roles.map((role) => [role.tmdb_cast_id, role.id]));
    return {
      cast: cast.map((member: unknown) => {
        const castId = isRecord(member) ? member.cast_id : undefined;
        const roleId = typeof castId === "number" ? roleByCastId.get(castId) : undefined;
        return isRecord(member) && roleId !== undefined
          ? { ...member, movie_character_id: roleId }
          : member;
      }),
    };
  }

  if (mediaType === "video_game") {
    const igdbClient = useIgdbClient();
    const { characters } = await loadGameCharacterCatalog(event, mediaId, () =>
      igdbClient.getGameCharacters(mediaId),
    );
    return {
      cast: characters.map((character) => ({
        id: character.identity_source === "local" ? null : character.igdb_character_id,
        game_character_id: character.game_character_id,
        identity_source: character.identity_source,
        stable_id: character.stable_id,
        name: character.name,
        character: character.name,
        profile_path: character.mug_shot?.image_id,
        gender: character.gender ?? null,
      })),
    };
  }

  if (mediaType === "audiobook" || mediaType === "podcast") {
    return { cast: [] };
  }

  if (mediaType === "advertisement" || mediaType === "toy") {
    return { cast: [] };
  }

  throw createError({
    statusCode: 400,
    message: `Unsupported media_type: ${mediaType}`,
  });
});
