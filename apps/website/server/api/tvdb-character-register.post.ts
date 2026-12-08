import { isRecord, readProperty } from "@app/shared-logic";
import { defineAdminHandler } from "../utils/auth-handlers";
import { useSupabaseAdmin } from "../utils/db/client";
import { throwCharacterRpcError } from "../utils/character-identity";
import { gameCharacterError, hasOnlyKeys, isUuid } from "../utils/game-character-validation";

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/**
 * Register a TVDB character as a DubbingBase role of one film or show, so an admin can link it to a global
 * character (or create one). A role that already exists for that name is returned as is.
 */
export default defineAdminHandler(async (event, admin) => {
  const body: unknown = await readBody(event);
  if (
    !isRecord(body) ||
    !hasOnlyKeys(body, ["request_id", "media_type", "media_id", "tvdb_character_id", "name"]) ||
    !isUuid(body.request_id) ||
    (body.media_type !== "movie" && body.media_type !== "tv") ||
    !isPositiveInteger(body.media_id) ||
    !isPositiveInteger(body.tvdb_character_id) ||
    typeof body.name !== "string" ||
    body.name.trim() === "" ||
    body.name.length > 300
  ) {
    throw gameCharacterError(400, "Character fields are invalid");
  }

  const supabase = useSupabaseAdmin(event);
  const isShow = body.media_type === "tv";
  const { data, error } = isShow
    ? await supabase.rpc("api_create_show_character", {
        p_actor_id: admin.id,
        p_request_id: body.request_id,
        p_tmdb_show_id: body.media_id,
        p_name: body.name,
        p_tvdb_character_id: body.tvdb_character_id,
      })
    : await supabase.rpc("api_create_movie_character", {
        p_actor_id: admin.id,
        p_request_id: body.request_id,
        p_tmdb_movie_id: body.media_id,
        p_name: body.name,
        p_tvdb_character_id: body.tvdb_character_id,
      });
  if (error) {
    // P0002: the film or show has no DubbingBase record yet (no dubbing project was ever saved for it).
    if (error.code === "P0002") {
      throw gameCharacterError(
        404,
        "This title is not in DubbingBase yet; add a dubbing project first",
      );
    }
    throwCharacterRpcError(error, "Character registration");
  }

  const roleId = readProperty(data, isShow ? "show_character_id" : "movie_character_id");
  const updatedAt = readProperty(data, "updated_at");
  if (typeof roleId !== "string" || typeof updatedAt !== "string") {
    throw gameCharacterError(500, "Character registration failed; no changes were saved");
  }
  return {
    kind: isShow ? ("show" as const) : ("movie" as const),
    role_id: roleId,
    updated_at: updatedAt,
    created: readProperty(data, "created") === true,
  };
});
