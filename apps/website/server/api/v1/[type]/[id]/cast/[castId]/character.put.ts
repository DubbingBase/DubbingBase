import { eqMediaRef, MEDIA_FILTER_EMBED } from "@app/shared-logic";
import * as v from "valibot";
import { defineApiRoute } from "../../../../../../utils/api-v1/define";
import { MEDIA_NOT_FOUND_DESCRIPTION, requireMedia } from "../../../../../../utils/api-v1/credits";
import { ApiError } from "../../../../../../utils/api-v1/errors";
import { mediaKey } from "../../../../../../utils/api-v1/media";
import {
  CharacterLinkBody,
  derivedRequestId,
  findTmdbCastEntry,
  linkMovieCharacter,
  MovieCastLink,
  MovieCharacterWrite,
  movieCharacterError,
} from "../../../../../../utils/api-v1/movie-characters";
import { positiveId } from "../../../../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../../../../utils/db/client";
import { useTmdbClient } from "../../../../../../utils";

export const route = defineApiRoute({
  summary: "Link a movie's TMDB cast entry to a DubbingBase character",
  description:
    "The same as `PUT /movies/{id}/characters/{characterId}/character`, addressed by the movie's TMDB cast entry instead of a movie character id. " +
    "`castId` is TMDB's `cast_id` of the entry in this movie's credits (not the person's TMDB id) and must belong to the movie on TMDB. " +
    "The first call registers the movie character of that entry, named as TMDB names the character. " +
    "Send `character_id` to link it to an existing DubbingBase character, to move it, or `null` to unlink; send `create_character` to create one and link it. " +
    "Credits are not touched, and names never link anything: only the ids you send do. " +
    "Retrying with the same `Idempotency-Key` returns the original result.",
  tags: ["Characters"],
  scope: "characters:update",
  idempotent: true,
  notFound: `${MEDIA_NOT_FOUND_DESCRIPTION}, the movie has no such cast entry on TMDB, or there is no link to remove`,
  params: v.object({ type: v.literal("movies"), id: positiveId, castId: positiveId }),
  query: v.object({}),
  body: CharacterLinkBody,
  response: MovieCastLink,
  handler: async ({ event, auth, params, body, idempotencyKey }) => {
    if (idempotencyKey === null)
      throw new ApiError(500, "internal_error", "Internal server error.");
    const key = mediaKey(params.type, params.id);
    await requireMedia(event, key);

    // The cast entry must belong to this movie according to TMDB.
    let credits: unknown;
    try {
      credits = await useTmdbClient().fetchMediaCredits("movie", params.id, "en-US");
    } catch (error) {
      console.error("TMDB credits lookup failed for a movie cast link", params.id, error);
      throw new ApiError(502, "upstream_error", "TMDB could not be reached; retry shortly.");
    }
    const entry = findTmdbCastEntry(credits, params.castId);
    if (!entry) throw new ApiError(404, "not_found", "This movie has no such cast entry.");
    if (!entry.character) {
      throw new ApiError(422, "invalid_request", "This cast entry has no character name on TMDB.");
    }

    const supabase = event.context.supabaseAdmin || useSupabaseAdmin(event);
    // A character that does not exist is refused before any role is registered for the entry.
    if (body.character_id) {
      const { data: character, error: characterError } = await supabase
        .from("characters")
        .select("id")
        .eq("id", body.character_id)
        .maybeSingle();
      if (characterError) throw characterError;
      if (!character) {
        throw new ApiError(422, "invalid_reference", "DubbingBase character not found.");
      }
    }

    const { data: existing, error: readError } = await eqMediaRef(
      supabase.from("movie_characters").select(`id, updated_at, ${MEDIA_FILTER_EMBED}`),
      key.contentType,
      key.contentId,
    )
      .eq("tmdb_cast_id", entry.castId)
      .maybeSingle();
    if (readError) throw readError;

    let role = existing;
    if (!role) {
      if (body.character_id === null) {
        throw new ApiError(404, "not_found", "This cast entry has no character link to remove.");
      }
      // The registration is its own database operation, so it takes its own request id, derived from
      // the key so that a retry finds the role it made.
      const { data, error } = await supabase.rpc("api_create_movie_character", {
        p_actor_id: auth.userId,
        p_request_id: await derivedRequestId(idempotencyKey, "movie-cast-role"),
        p_tmdb_movie_id: key.contentId,
        p_name: entry.character,
        p_tmdb_cast_id: entry.castId,
      });
      if (error) throw movieCharacterError(error, "api_create_movie_character");
      const created = v.parse(MovieCharacterWrite, data);
      role = { id: created.movie_character_id, updated_at: created.updated_at };
    }

    const link = await linkMovieCharacter(supabase, auth.userId, role, body, idempotencyKey);
    return {
      ...link,
      tmdb_person_id: entry.personId,
      person_name: entry.personName,
      character: entry.character,
    };
  },
});

export default route.handler;
