import { eqMediaRef, MEDIA_FILTER_EMBED } from "@app/shared-logic";
import * as v from "valibot";
import { defineApiRoute } from "../../../../../../utils/api-v1/define";
import { requireMedia } from "../../../../../../utils/api-v1/credits";
import { ApiError } from "../../../../../../utils/api-v1/errors";
import {
  characterLinkError,
  GameCharacterLink,
} from "../../../../../../utils/api-v1/game-characters";
import {
  CharacterLinkBody,
  linkMovieCharacter,
  MovieCharacterLink,
} from "../../../../../../utils/api-v1/movie-characters";
import {
  linkShowCharacter,
  ShowCharacterLink,
} from "../../../../../../utils/api-v1/show-characters";
import { mediaKey } from "../../../../../../utils/api-v1/media";
import { positiveId } from "../../../../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../../../../utils/db/client";

export const route = defineApiRoute({
  summary: "Link a game, movie or show character to a DubbingBase character, or create one",
  description:
    "A DubbingBase character is one identity across titles; each title keeps its own game, movie or show characters, performers and credits. " +
    "Send `character_id` to link this character to an existing DubbingBase character, to move it to another, or `null` to unlink it. " +
    "Send `create_character` to create a DubbingBase character and link this character to it in one step (the name defaults to the role's); " +
    "it is refused when the character is already linked. A character is never created without a link. " +
    "Credits are not touched, and names never link anything: only the ids you send do. " +
    "Retrying with the same `Idempotency-Key` returns the original result.",
  tags: ["Characters"],
  scope: "characters:update",
  idempotent: true,
  params: v.object({
    type: v.picklist(["games", "movies", "shows"]),
    id: positiveId,
    characterId: v.pipe(v.string(), v.uuid(), v.toLowerCase()),
  }),
  query: v.object({}),
  body: CharacterLinkBody,
  response: v.union([GameCharacterLink, MovieCharacterLink, ShowCharacterLink]),
  handler: async ({ event, auth, params, body, idempotencyKey }) => {
    if (idempotencyKey === null)
      throw new ApiError(500, "internal_error", "Internal server error.");
    const key = mediaKey(params.type, params.id);
    await requireMedia(event, key);
    const supabase = event.context.supabaseAdmin || useSupabaseAdmin(event);

    if (params.type === "shows") {
      const { data: showRole, error: showReadError } = await eqMediaRef(
        supabase.from("show_characters").select(`id, updated_at, ${MEDIA_FILTER_EMBED}`),
        key.contentType,
        key.contentId,
      )
        .eq("id", params.characterId)
        .maybeSingle();
      if (showReadError) throw showReadError;
      if (!showRole) throw new ApiError(404, "not_found", "Show character not found.");
      return await linkShowCharacter(supabase, auth.userId, showRole, body, idempotencyKey);
    }
    if (params.type === "movies") {
      const { data: movieRole, error: movieReadError } = await eqMediaRef(
        supabase.from("movie_characters").select(`id, updated_at, ${MEDIA_FILTER_EMBED}`),
        key.contentType,
        key.contentId,
      )
        .eq("id", params.characterId)
        .maybeSingle();
      if (movieReadError) throw movieReadError;
      if (!movieRole) throw new ApiError(404, "not_found", "Movie character not found.");
      return await linkMovieCharacter(supabase, auth.userId, movieRole, body, idempotencyKey);
    }

    // The database functions want the game character's current version; a change in between is a
    // retryable 409 rather than a lost update.
    const { data: role, error: readError } = await eqMediaRef(
      supabase.from("game_characters").select(`id, updated_at, ${MEDIA_FILTER_EMBED}`),
      key.contentType,
      key.contentId,
    )
      .eq("id", params.characterId)
      .maybeSingle();
    if (readError) throw readError;
    if (!role) throw new ApiError(404, "not_found", "Game character not found.");

    if (body.create_character !== undefined) {
      const { data, error } = await supabase.rpc("api_create_character_for_game_character", {
        p_actor_id: auth.userId,
        p_request_id: idempotencyKey,
        p_game_character_id: role.id,
        p_expected_updated_at: role.updated_at,
        ...(body.create_character.name === undefined ? {} : { p_name: body.create_character.name }),
      });
      if (error) throw characterLinkError(error, "api_create_character_for_game_character");
      return v.parse(GameCharacterLink, data);
    }

    const characterId = body.character_id ?? null;
    if (characterId !== null) {
      const { data: character, error: characterReadError } = await supabase
        .from("characters")
        .select("id")
        .eq("id", characterId)
        .maybeSingle();
      if (characterReadError) throw characterReadError;
      if (!character) {
        throw new ApiError(422, "invalid_reference", "DubbingBase character not found.");
      }
    }
    const { data, error } = await supabase.rpc("api_set_game_character_character", {
      p_actor_id: auth.userId,
      p_request_id: idempotencyKey,
      p_game_character_id: role.id,
      p_expected_updated_at: role.updated_at,
      p_character_id: characterId,
    });
    if (error) throw characterLinkError(error, "api_set_game_character_character");
    return v.parse(GameCharacterLink, data);
  },
});

export default route.handler;
