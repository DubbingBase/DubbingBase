import { isRecord, readProperty } from "@app/shared-logic";
import { defineAdminHandler } from "../../../utils/auth-handlers";
import { useSupabaseAdmin } from "../../../utils/db/client";
import { throwCharacterRpcError } from "../../../utils/character-identity";
import { gameCharacterError, hasOnlyKeys, isUuid } from "../../../utils/game-character-validation";

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/**
 * Link a movie role to a global character, move it to another one, or unlink it
 * (`character_id: null`). The role page of a film is the movie twin of the game role page.
 */
export default defineAdminHandler(async (event, admin) => {
  const movieCharacterId = getRouterParam(event, "id");
  const body: unknown = await readBody(event);
  if (
    !isUuid(movieCharacterId) ||
    !isRecord(body) ||
    !hasOnlyKeys(body, ["request_id", "expected_updated_at", "character_id"]) ||
    !isUuid(body.request_id) ||
    !isTimestamp(body.expected_updated_at) ||
    !("character_id" in body) ||
    (body.character_id !== null && !isUuid(body.character_id))
  ) {
    throw gameCharacterError(400, "Character link is invalid");
  }

  const { data, error } = await useSupabaseAdmin(event).rpc("api_set_movie_character_character", {
    p_actor_id: admin.id,
    p_request_id: body.request_id,
    p_movie_character_id: movieCharacterId,
    p_expected_updated_at: body.expected_updated_at,
    p_character_id: body.character_id,
  });
  if (error) throwCharacterRpcError(error, "Character link");

  const characterId = readProperty(data, "character_id");
  const updatedAt = readProperty(data, "updated_at");
  if (typeof updatedAt !== "string") {
    throw gameCharacterError(500, "Character link failed; no changes were saved");
  }
  return {
    movie_character_id: movieCharacterId,
    character_id: typeof characterId === "string" ? characterId : null,
    updated_at: updatedAt,
  };
});
