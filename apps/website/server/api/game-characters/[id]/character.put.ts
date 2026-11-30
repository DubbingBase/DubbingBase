import { isRecord } from "@app/shared-logic";
import { defineAdminHandler } from "../../../utils/auth-handlers";
import { useSupabaseAdmin } from "../../../utils/db/client";
import { throwCharacterRpcError } from "../../../utils/character-identity";
import { gameCharacterError, hasOnlyKeys, isUuid } from "../../../utils/game-character-validation";

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** Link a role to a global character, move it to another one, or unlink it (`character_id: null`). */
export default defineAdminHandler(async (event, admin) => {
  const gameCharacterId = getRouterParam(event, "id");
  const body: unknown = await readBody(event);
  if (
    !isUuid(gameCharacterId) ||
    !isRecord(body) ||
    !hasOnlyKeys(body, ["request_id", "expected_updated_at", "character_id"]) ||
    !isUuid(body.request_id) ||
    !isTimestamp(body.expected_updated_at) ||
    !("character_id" in body) ||
    (body.character_id !== null && !isUuid(body.character_id))
  ) {
    throw gameCharacterError(400, "Character link is invalid");
  }

  const { data, error } = await useSupabaseAdmin(event).rpc("set_game_character_character", {
    p_actor_id: admin.id,
    p_request_id: body.request_id,
    p_game_character_id: gameCharacterId,
    p_expected_updated_at: body.expected_updated_at,
    p_character_id: body.character_id,
  });
  if (error) throwCharacterRpcError(error, "Character link");

  const result = data?.[0];
  if (!result) throw gameCharacterError(500, "Character link failed; no changes were saved");
  return {
    game_character_id: result.game_character_id,
    character_id: result.character_id,
    updated_at: result.updated_at,
    audit_log_id: result.audit_log_id,
    replayed: result.replayed,
  };
});
