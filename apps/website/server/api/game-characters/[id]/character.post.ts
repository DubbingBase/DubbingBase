import { isRecord } from "@app/shared-logic";
import { defineAdminHandler } from "../../../utils/auth-handlers";
import { useSupabaseAdmin } from "../../../utils/db/client";
import { throwCharacterRpcError } from "../../../utils/character-identity";
import { gameCharacterError, hasOnlyKeys, isUuid } from "../../../utils/game-character-validation";

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** Create a global character and link this role to it in one transaction. The name defaults to the role's. */
export default defineAdminHandler(async (event, admin) => {
  const gameCharacterId = getRouterParam(event, "id");
  const body: unknown = await readBody(event);
  if (
    !isUuid(gameCharacterId) ||
    !isRecord(body) ||
    !hasOnlyKeys(body, ["request_id", "expected_updated_at", "name"]) ||
    !isUuid(body.request_id) ||
    !isTimestamp(body.expected_updated_at) ||
    ("name" in body &&
      (typeof body.name !== "string" || body.name.trim() === "" || body.name.length > 300))
  ) {
    throw gameCharacterError(400, "Character fields are invalid");
  }

  const { data, error } = await useSupabaseAdmin(event).rpc("create_character_for_game_character", {
    p_actor_id: admin.id,
    p_request_id: body.request_id,
    p_game_character_id: gameCharacterId,
    p_expected_updated_at: body.expected_updated_at,
    ...(typeof body.name === "string" ? { p_name: body.name } : {}),
  });
  if (error) throwCharacterRpcError(error, "Character creation");

  const result = data?.[0];
  if (!result) throw gameCharacterError(500, "Character creation failed; no changes were saved");
  return {
    character_id: result.character_id,
    game_character_id: result.game_character_id,
    updated_at: result.updated_at,
    audit_log_id: result.audit_log_id,
    replayed: result.replayed,
  };
});
