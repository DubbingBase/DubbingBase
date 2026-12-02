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
import {
  findTmdbCreditRole,
  linkShowCharacter,
  ShowCastLink,
  ShowCharacterWrite,
  showCharacterError,
  tmdbCreditId,
} from "../../../../../../utils/api-v1/show-characters";
import { positiveId } from "../../../../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../../../../utils/db/client";
import { useTmdbClient } from "../../../../../../utils";

const positiveIdText = v.pipe(v.string(), v.regex(/^[1-9][0-9]{0,17}$/));

export const route = defineApiRoute({
  summary: "Link a TMDB cast entry of a movie or show to a DubbingBase character",
  description:
    "The same as `PUT /{movies|shows}/{id}/characters/{characterId}/character`, addressed by the TMDB cast entry instead of a character id. " +
    "For a movie, `castId` is TMDB's `cast_id` of the entry in the movie's credits (not the person's TMDB id); for a show, it is TMDB's `credit_id` of the role (24 hex digits) in the show's aggregate credits. It must belong to the title on TMDB. " +
    "The first call registers the character of that entry, named as TMDB names the character. " +
    "Send `character_id` to link it to an existing DubbingBase character, to move it, or `null` to unlink; send `create_character` to create one and link it. " +
    "To link the website cast card, pass the returned `movie_character_id` or `show_character_id` to `POST /{type}/{id}/credits/sync` for up to 50 credits at once. Include each existing credit’s language, voice actor, actor_id and character name so sync can match it. To update a specific credit by ID, PATCH `/{type}/{id}/credits/{workId}` with just the role ID. Keep actor_id so the credit stays on the actor’s card. The PUT alone leaves existing credits unchanged. " +
    "Retrying with the same `Idempotency-Key` returns the original result.",
  tags: ["Characters"],
  scope: "characters:update",
  idempotent: true,
  notFound: `${MEDIA_NOT_FOUND_DESCRIPTION}, the title has no such cast entry on TMDB, or there is no link to remove`,
  params: v.object({
    type: v.picklist(["movies", "shows"]),
    id: positiveId,
    castId: v.union([positiveIdText, tmdbCreditId]),
  }),
  query: v.object({}),
  body: CharacterLinkBody,
  response: v.union([MovieCastLink, ShowCastLink]),
  handler: async ({ event, auth, params, body, idempotencyKey }) => {
    if (idempotencyKey === null)
      throw new ApiError(500, "internal_error", "Internal server error.");
    const key = mediaKey(params.type, params.id);
    await requireMedia(event, key);
    if (params.type === "shows") {
      return await linkShowCreditRole(
        event,
        auth.userId,
        key,
        params.id,
        params.castId,
        body,
        idempotencyKey,
      );
    }
    const movieCastId = Number(params.castId);
    if (!Number.isSafeInteger(movieCastId) || movieCastId < 1) {
      throw new ApiError(404, "not_found", "This movie has no such cast entry.");
    }

    // The cast entry must belong to this movie according to TMDB.
    let credits: unknown;
    try {
      credits = await useTmdbClient().fetchMediaCredits("movie", params.id, "en-US");
    } catch (error) {
      console.error("TMDB credits lookup failed for a movie cast link", params.id, error);
      throw new ApiError(502, "upstream_error", "TMDB could not be reached; retry shortly.");
    }
    const entry = findTmdbCastEntry(credits, movieCastId);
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

/** The show twin of the movie flow: the credit must belong to the show's aggregate credits on TMDB. */
async function linkShowCreditRole(
  event: Parameters<typeof requireMedia>[0],
  userId: string,
  key: ReturnType<typeof mediaKey>,
  showId: number,
  creditId: string,
  body: v.InferOutput<typeof CharacterLinkBody>,
  idempotencyKey: string,
) {
  if (!/^[0-9a-f]{24}$/.test(creditId)) {
    throw new ApiError(404, "not_found", "This show has no such credit.");
  }
  let credits: unknown;
  try {
    credits = await useTmdbClient().fetchMediaCredits("tv", showId, "en-US");
  } catch (error) {
    console.error("TMDB credits lookup failed for a show credit link", showId, error);
    throw new ApiError(502, "upstream_error", "TMDB could not be reached; retry shortly.");
  }
  const entry = findTmdbCreditRole(credits, creditId);
  if (!entry) throw new ApiError(404, "not_found", "This show has no such credit.");
  if (!entry.character) {
    throw new ApiError(422, "invalid_request", "This credit has no character name on TMDB.");
  }

  const supabase = event.context.supabaseAdmin || useSupabaseAdmin(event);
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
    supabase.from("show_characters").select(`id, updated_at, ${MEDIA_FILTER_EMBED}`),
    key.contentType,
    key.contentId,
  )
    .eq("tmdb_credit_id", entry.creditId)
    .maybeSingle();
  if (readError) throw readError;

  let role = existing;
  if (!role) {
    if (body.character_id === null) {
      throw new ApiError(404, "not_found", "This credit has no character link to remove.");
    }
    const { data, error } = await supabase.rpc("api_create_show_character", {
      p_actor_id: userId,
      p_request_id: await derivedRequestId(idempotencyKey, "show-credit-role"),
      p_tmdb_show_id: showId,
      p_name: entry.character,
      p_tmdb_credit_id: entry.creditId,
    });
    if (error) throw showCharacterError(error, "api_create_show_character");
    const created = v.parse(ShowCharacterWrite, data);
    role = { id: created.show_character_id, updated_at: created.updated_at };
  }

  const link = await linkShowCharacter(supabase, userId, role, body, idempotencyKey);
  return {
    ...link,
    tmdb_person_id: entry.personId,
    person_name: entry.personName,
    character: entry.character,
  };
}
