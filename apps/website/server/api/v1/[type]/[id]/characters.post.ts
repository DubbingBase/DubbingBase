import * as v from "valibot";
import { defineApiRoute } from "../../../../utils/api-v1/define";
import { notifyCreditChange, requireMedia } from "../../../../utils/api-v1/credits";
import { ApiError } from "../../../../utils/api-v1/errors";
import { characterError, GameCharacterWrite } from "../../../../utils/api-v1/game-characters";
import {
  MovieCharacterWrite,
  movieCharacterError,
} from "../../../../utils/api-v1/movie-characters";
import {
  ShowCharacterWrite,
  showCharacterError,
  tmdbCreditId,
} from "../../../../utils/api-v1/show-characters";
import { mediaKey, sitePath } from "../../../../utils/api-v1/media";
import { positiveId } from "../../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../../utils/db/client";

export const route = defineApiRoute({
  summary: "Register a game, movie or show character",
  description:
    "A game character is registered for the game (optionally with its IGDB id); a movie character stands for one TMDB cast entry of the movie (`tmdb_cast_id`, TMDB's `cast_id`); a show character stands for one TMDB credit of the show (`tmdb_credit_id`, TMDB's `credit_id`). Movies and shows can include `tvdb_character_id`. " +
    "A role that already exists (same cast entry, or same name) is returned as is with `created: false`.",
  tags: ["Characters"],
  scope: "characters:create",
  notFound: "The game, movie or show has no local DubbingBase record.",
  idempotent: true,
  params: v.object({ type: v.picklist(["games", "movies", "shows"]), id: positiveId }),
  query: v.object({}),
  body: v.strictObject({
    name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
    /**
     * The character's id on IGDB, taken from IGDB itself. Stored as given: the API never calls
     * IGDB, so it cannot confirm the id belongs to this game.
     */
    igdb_character_id: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))), null),
    /**
     * Movies only: TMDB's `cast_id` of the cast entry in the movie's credits (not the person's id). Stored as
     * given: use `PUT /movies/{id}/cast/{castId}/character` to have it checked against TMDB.
     */
    tmdb_cast_id: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))), null),
    /**
     * Shows only: TMDB's `credit_id` of the role in the show's credits (not the person's id). Stored as given:
     * use `PUT /shows/{id}/cast/{creditId}/character` to have it checked against TMDB.
     */
    tmdb_credit_id: v.optional(v.nullable(tmdbCreditId), null),
    /**
     * Movies and shows: the id of the TVDB character this role stands for, taken from TVDB itself. Stored as
     * given: the API never calls TVDB, so it cannot confirm the id belongs to this title.
     */
    tvdb_character_id: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))), null),
  }),
  response: v.union([GameCharacterWrite, MovieCharacterWrite, ShowCharacterWrite]),
  handler: async ({ event, auth, params, body, idempotencyKey }) => {
    if (idempotencyKey === null)
      throw new ApiError(500, "internal_error", "Internal server error.");
    const key = mediaKey(params.type, params.id);
    const misplaced =
      params.type === "games"
        ? body.tvdb_character_id !== null
          ? "tvdb_character_id only applies to movies and shows."
          : body.tmdb_cast_id !== null
            ? "tmdb_cast_id only applies to movies."
            : body.tmdb_credit_id !== null
              ? "tmdb_credit_id only applies to shows."
              : null
        : body.igdb_character_id !== null
          ? "igdb_character_id only applies to games."
          : params.type === "movies"
            ? body.tmdb_credit_id !== null
              ? "tmdb_credit_id only applies to shows."
              : null
            : body.tmdb_cast_id !== null
              ? "tmdb_cast_id only applies to movies."
              : null;
    if (misplaced !== null) throw new ApiError(422, "invalid_request", misplaced);
    await requireMedia(event, key);
    if (params.type === "shows") {
      const { data, error } = await (event.context.supabaseAdmin || useSupabaseAdmin(event)).rpc(
        "api_create_show_character",
        {
          p_actor_id: auth.userId,
          p_request_id: idempotencyKey,
          p_tmdb_show_id: key.contentId,
          p_name: body.name,
          ...(body.tmdb_credit_id === null ? {} : { p_tmdb_credit_id: body.tmdb_credit_id }),
          ...(body.tvdb_character_id === null
            ? {}
            : { p_tvdb_character_id: body.tvdb_character_id }),
        },
      );
      if (error) throw showCharacterError(error, "api_create_show_character");
      const result = v.parse(ShowCharacterWrite, data);
      if (result.created) {
        notifyCreditChange(event, auth.userId, {
          entity: "show",
          entityId: `${key.contentType}/${key.contentId}`,
          detail: `show character "${result.name}" registered`,
          path: sitePath(key.segment, key.contentId),
          subject: `${key.contentType} #${key.contentId}`,
          tag: "API · character registered",
          fields: [{ name: "Character", value: result.name }],
        });
      }
      return result;
    }
    if (params.type === "movies") {
      const { data, error } = await (event.context.supabaseAdmin || useSupabaseAdmin(event)).rpc(
        "api_create_movie_character",
        {
          p_actor_id: auth.userId,
          p_request_id: idempotencyKey,
          p_tmdb_movie_id: key.contentId,
          p_name: body.name,
          ...(body.tmdb_cast_id === null ? {} : { p_tmdb_cast_id: body.tmdb_cast_id }),
          ...(body.tvdb_character_id === null
            ? {}
            : { p_tvdb_character_id: body.tvdb_character_id }),
        },
      );
      if (error) throw movieCharacterError(error, "api_create_movie_character");
      const result = v.parse(MovieCharacterWrite, data);
      if (result.created) {
        notifyCreditChange(event, auth.userId, {
          entity: "movie",
          entityId: `${key.contentType}/${key.contentId}`,
          detail: `movie character "${result.name}" registered`,
          path: sitePath(key.segment, key.contentId),
          subject: `${key.contentType} #${key.contentId}`,
          tag: "API · character registered",
          fields: [{ name: "Character", value: result.name }],
        });
      }
      return result;
    }
    const { data, error } = await (event.context.supabaseAdmin || useSupabaseAdmin(event)).rpc(
      "api_create_game_character",
      {
        p_actor_id: auth.userId,
        p_request_id: idempotencyKey,
        p_igdb_game_id: key.contentId,
        p_name: body.name,
        p_igdb_character_id: body.igdb_character_id,
      },
    );
    if (error) throw characterError(error, "api_create_game_character");
    const result = v.parse(GameCharacterWrite, data);
    if (result.created) {
      notifyCreditChange(event, auth.userId, {
        entity: "game",
        entityId: `${key.contentType}/${key.contentId}`,
        detail: `game character "${result.name}" registered`,
        path: sitePath(key.segment, key.contentId),
        subject: `${key.contentType} #${key.contentId}`,
        tag: "API · character registered",
        fields: [{ name: "Character", value: result.name }],
      });
    }
    return result;
  },
});

export default route.handler;
