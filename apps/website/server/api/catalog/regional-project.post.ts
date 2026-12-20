import { createError, getHeader, readBody, setHeader } from "h3";
import * as v from "valibot";
import { canEditCatalog } from "../../../src/utils/catalog-editor-access";
import { defineUserHandler } from "../../utils/auth-handlers";
import { dubbingLanguage, mediaKey, mediaSegment } from "../../utils/api-v1/media";
import { useSupabaseAdmin } from "../../utils/db/client";
import { invalidateKnownContentIds } from "../../utils/db/known-content-ids";
import { isUuid } from "../../utils/game-character-validation";

const input = v.strictObject({
  type: mediaSegment,
  id: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  language: dubbingLanguage,
});

// The public API uses admin-owned tokens. A signed-in editor uses the same audited
// resolver with their own identity, never an actor id or token supplied by the form.
export default defineUserHandler(async (event, user) => {
  setHeader(event, "Cache-Control", "no-store");
  if (!canEditCatalog(user.app_metadata))
    throw createError({ statusCode: 403, message: "Catalog editor access required" });
  const requestId = getHeader(event, "Idempotency-Key");
  if (!isUuid(requestId)) throw createError({ statusCode: 400, message: "Expected Idempotency-Key UUID" });
  const body = v.safeParse(input, await readBody(event));
  if (!body.success) throw createError({ statusCode: 400, message: "Invalid regional project request" });
  const media = mediaKey(body.output.type, body.output.id);
  const { data, error } = await (event.context.supabaseAdmin || useSupabaseAdmin(event)).rpc(
    "find_or_create_dubbing_project",
    {
      p_actor_id: user.id,
      p_voice_actor_id: null,
      p_request_id: requestId,
      p_content_type: media.contentType,
      p_content_id: media.contentId,
      p_language: body.output.language,
    },
  );
  if (error) {
    if (error.code === "42501") throw createError({ statusCode: 403, message: "Not authorized" });
    if (error.code === "23503") throw createError({ statusCode: 404, message: "Catalog media not found" });
    if (error.code === "22023") throw createError({ statusCode: 400, message: "Invalid project reference" });
    if (["23505", "55000", "40001", "40P01"].includes(error.code))
      throw createError({ statusCode: 409, message: "Conflicting project request" });
    throw createError({ statusCode: 500, message: "Regional project creation failed" });
  }
  const project = data?.[0];
  if (!project) throw createError({ statusCode: 500, message: "Missing regional project" });
  if (project.audit_log_id && !project.replayed) await invalidateKnownContentIds();
  return { id: project.project_id, language: body.output.language, replayed: project.replayed };
});
