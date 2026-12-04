import { eqMediaRef, MEDIA_FILTER_EMBED } from "@app/shared-logic";
import * as v from "valibot";
import { defineApiRoute } from "../../../../../utils/api-v1/define";
import { requireMedia } from "../../../../../utils/api-v1/credits";
import { ApiError } from "../../../../../utils/api-v1/errors";
import { characterError, GameCharacter } from "../../../../../utils/api-v1/game-characters";
import { MovieCharacter, movieCharacterError } from "../../../../../utils/api-v1/movie-characters";
import {
  ShowCharacter,
  showCharacterError,
  tmdbCreditId,
} from "../../../../../utils/api-v1/show-characters";
import { mediaKey } from "../../../../../utils/api-v1/media";
import { positiveId } from "../../../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../../../utils/db/client";

export const route = defineApiRoute({
  summary: "Set the references of a game, movie or show character",
  description:
    "Games take `igdb_character_id` and `wikidata_qid`; movies take `tmdb_cast_id` (TMDB's `cast_id` of the entry) and `wikidata_qid`; shows take `tmdb_credit_id` (TMDB's `credit_id` of the role) and `wikidata_qid`. Movies and shows also take `tvdb_character_id`. `null` clears a reference.",
  tags: ["Characters"],
  scope: "characters:update",
  idempotent: true,
  params: v.object({
    type: v.picklist(["games", "movies", "shows"]),
    id: positiveId,
    characterId: v.pipe(v.string(), v.uuid(), v.toLowerCase()),
  }),
  query: v.object({}),
  body: v.strictObject({
    references: v.pipe(
      v.strictObject({
        /** IGDB character id, stored as given (never checked against IGDB); null unlinks. */
        igdb_character_id: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1)))),
        /** Wikidata item such as Q42; null unlinks. */
        wikidata_qid: v.optional(v.nullable(v.pipe(v.string(), v.regex(/^Q[1-9][0-9]*$/)))),
        /** Movies only: TMDB's `cast_id` of the cast entry, stored as given; null clears it. */
        tmdb_cast_id: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1)))),
        /** Shows only: TMDB's `credit_id` of the role, stored as given; null clears it. */
        tmdb_credit_id: v.optional(v.nullable(tmdbCreditId)),
        /** Movies and shows: the TVDB character this role stands for, stored as given; null clears it. */
        tvdb_character_id: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1)))),
      }),
      v.check((references) => Object.keys(references).length > 0, "give at least one reference"),
    ),
  }),
  response: v.union([GameCharacter, MovieCharacter, ShowCharacter]),
  handler: async ({ event, auth, params, body, idempotencyKey }) => {
    if (idempotencyKey === null)
      throw new ApiError(500, "internal_error", "Internal server error.");
    const key = mediaKey(params.type, params.id);
    const {
      igdb_character_id: igdbId,
      tmdb_cast_id: castId,
      tmdb_credit_id: creditId,
      tvdb_character_id: tvdbId,
    } = body.references;
    const misplaced =
      params.type === "games"
        ? tvdbId !== undefined
          ? "tvdb_character_id only applies to movies and shows."
          : castId !== undefined
            ? "tmdb_cast_id only applies to movies."
            : creditId !== undefined
              ? "tmdb_credit_id only applies to shows."
              : null
        : igdbId !== undefined
          ? "igdb_character_id only applies to games."
          : params.type === "movies"
            ? creditId !== undefined
              ? "tmdb_credit_id only applies to shows."
              : null
            : castId !== undefined
              ? "tmdb_cast_id only applies to movies."
              : null;
    if (misplaced !== null) throw new ApiError(422, "invalid_request", misplaced);
    await requireMedia(event, key);
    const supabase = event.context.supabaseAdmin || useSupabaseAdmin(event);
    if (params.type === "shows") {
      const { data: role, error: roleError } = await eqMediaRef(
        supabase.from("show_characters").select(`id, updated_at, ${MEDIA_FILTER_EMBED}`),
        key.contentType,
        key.contentId,
      )
        .eq("id", params.characterId)
        .maybeSingle();
      if (roleError) throw roleError;
      if (!role) throw new ApiError(404, "not_found", "Show character not found.");
      const { data, error } = await supabase.rpc("api_update_show_character_references", {
        p_actor_id: auth.userId,
        p_request_id: idempotencyKey,
        p_show_character_id: role.id,
        p_expected_updated_at: role.updated_at,
        p_references: body.references,
      });
      if (error) throw showCharacterError(error, "api_update_show_character_references");
      return v.parse(ShowCharacter, data);
    }
    if (params.type === "movies") {
      const { data: role, error: roleError } = await eqMediaRef(
        supabase.from("movie_characters").select(`id, updated_at, ${MEDIA_FILTER_EMBED}`),
        key.contentType,
        key.contentId,
      )
        .eq("id", params.characterId)
        .maybeSingle();
      if (roleError) throw roleError;
      if (!role) throw new ApiError(404, "not_found", "Movie character not found.");
      const { data, error } = await supabase.rpc("api_update_movie_character_references", {
        p_actor_id: auth.userId,
        p_request_id: idempotencyKey,
        p_movie_character_id: role.id,
        p_expected_updated_at: role.updated_at,
        p_references: body.references,
      });
      if (error) throw movieCharacterError(error, "api_update_movie_character_references");
      return v.parse(MovieCharacter, data);
    }
    // The database function wants the character's current version; a change in between is a
    // retryable 409 rather than a lost update.
    const { data: character, error: readError } = await eqMediaRef(
      supabase.from("game_characters").select(`id, updated_at, ${MEDIA_FILTER_EMBED}`),
      key.contentType,
      key.contentId,
    )
      .eq("id", params.characterId)
      .maybeSingle();
    if (readError) throw readError;
    if (!character) throw new ApiError(404, "not_found", "Game character not found.");

    const { data, error } = await supabase.rpc("api_update_game_character_references", {
      p_actor_id: auth.userId,
      p_request_id: idempotencyKey,
      p_game_character_id: character.id,
      p_expected_updated_at: character.updated_at,
      p_references: body.references,
    });
    if (error) throw characterError(error, "api_update_game_character_references");
    return v.parse(GameCharacter, data);
  },
});

export default route.handler;
