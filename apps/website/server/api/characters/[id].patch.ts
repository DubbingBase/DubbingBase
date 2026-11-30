import { isRecord } from "@app/shared-logic";
import { defineAdminHandler } from "../../utils/auth-handlers";
import { useSupabaseAdmin } from "../../utils/db/client";
import { throwCharacterRpcError } from "../../utils/character-identity";
import { gameCharacterError, hasOnlyKeys, isUuid } from "../../utils/game-character-validation";

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function textLabels(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const labels: Record<string, string> = {};
  for (const [locale, label] of Object.entries(value)) {
    if (typeof label !== "string") return undefined;
    labels[locale] = label;
  }
  return labels;
}

export default defineAdminHandler(async (event, admin) => {
  const characterId = getRouterParam(event, "id");
  const body: unknown = await readBody(event);
  if (
    !isUuid(characterId) ||
    !isRecord(body) ||
    !hasOnlyKeys(body, ["request_id", "expected_updated_at", "name", "localized_names"]) ||
    !isUuid(body.request_id) ||
    !isTimestamp(body.expected_updated_at) ||
    !("name" in body || "localized_names" in body) ||
    ("name" in body && (typeof body.name !== "string" || body.name.trim() === "")) ||
    ("localized_names" in body && textLabels(body.localized_names) === undefined)
  ) {
    throw gameCharacterError(400, "Character fields are invalid");
  }

  const labels = textLabels(body.localized_names);
  const { data, error } = await useSupabaseAdmin(event).rpc("update_character_names", {
    p_actor_id: admin.id,
    p_request_id: body.request_id,
    p_character_id: characterId,
    p_expected_updated_at: body.expected_updated_at,
    ...(typeof body.name === "string" ? { p_name: body.name } : {}),
    ...(labels === undefined ? {} : { p_localized_names: labels }),
  });
  if (error) throwCharacterRpcError(error, "Character update");

  const result = data?.[0];
  if (!result) throw gameCharacterError(500, "Character update failed; no changes were saved");
  return {
    character_id: result.character_id,
    updated_at: result.updated_at,
    audit_log_id: result.audit_log_id,
    replayed: result.replayed,
  };
});
