import { eqMediaRef, MEDIA_FILTER_EMBED } from "@app/shared-logic";
import * as v from "valibot";
import { defineApiRoute } from "../../../../../../utils/api-v1/define";
import { requireMedia } from "../../../../../../utils/api-v1/credits";
import { ApiError } from "../../../../../../utils/api-v1/errors";
import {
  characterLinkError,
  GameCharacterLink,
} from "../../../../../../utils/api-v1/game-characters";
import { mediaKey } from "../../../../../../utils/api-v1/media";
import { positiveId } from "../../../../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../../../../utils/db/client";

export const route = defineApiRoute({
  summary: "Link a game character to a DubbingBase character, or create one",
  description:
    "A DubbingBase character is one identity across titles; each title keeps its own game characters, performers and credits. " +
    "Send `character_id` to link this game character to an existing DubbingBase character, to move it to another, or `null` to unlink it. " +
    "Send `create_character` to create a DubbingBase character and link this game character to it in one step (the name defaults to the game character's); " +
    "it is refused when the game character is already linked. A character is never created without a link. " +
    "Credits are not touched, and names never link anything: only the ids you send do. " +
    "Retrying with the same `Idempotency-Key` returns the original result.",
  tags: ["Characters"],
  scope: "characters:update",
  idempotent: true,
  params: v.object({
    type: v.literal("games"),
    id: positiveId,
    characterId: v.pipe(v.string(), v.uuid(), v.toLowerCase()),
  }),
  query: v.object({}),
  body: v.pipe(
    v.strictObject({
      /** The DubbingBase character to link to; null unlinks. */
      character_id: v.optional(v.nullable(v.pipe(v.string(), v.uuid(), v.toLowerCase()))),
      /** Create a DubbingBase character and link to it. */
      create_character: v.optional(
        v.strictObject({
          name: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300))),
        }),
      ),
    }),
    v.check(
      (body) => (body.character_id !== undefined) !== (body.create_character !== undefined),
      "give either character_id or create_character",
    ),
  ),
  response: GameCharacterLink,
  handler: async ({ event, auth, params, body, idempotencyKey }) => {
    if (idempotencyKey === null)
      throw new ApiError(500, "internal_error", "Internal server error.");
    const key = mediaKey(params.type, params.id);
    await requireMedia(event, key);
    const supabase = event.context.supabaseAdmin || useSupabaseAdmin(event);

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
