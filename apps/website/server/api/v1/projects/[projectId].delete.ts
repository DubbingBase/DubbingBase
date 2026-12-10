import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { errorCode, notifyCreditChange } from "../../../utils/api-v1/credits";
import { ApiError } from "../../../utils/api-v1/errors";
import { apiMediaPath, segmentOf, sitePath } from "../../../utils/api-v1/media";
import { useSupabaseAdmin } from "../../../utils/db/client";
import { positiveId } from "../../../utils/api-v1/voice-actors";

const DeleteResult = v.object({
  id: v.number(),
  language: v.string(),
  media: v.object({ kind: v.string(), content_id: v.number() }),
  audit_id: v.string(),
  replayed: v.boolean(),
});

export const route = defineApiRoute({
  summary: "Delete an empty dubbing project",
  description:
    "Deletes a dubbing project that holds no credits, crew assignments or attachments, for example an empty language left behind after its credits were removed. " +
    "A project that still holds any of them is refused with `409 project_not_empty`: delete its credits first (`DELETE /{type}/{id}/credits/{workId}`). " +
    "The deleted project row is kept in the audit log. Retrying with the same Idempotency-Key returns the original receipt.",
  tags: ["Projects"],
  scope: "credits:delete",
  idempotent: true,
  params: v.object({ projectId: positiveId }),
  query: v.object({}),
  notFound: "Dubbing project not found (or it was already deleted).",
  response: v.object({
    /** The deleted project. */
    id: v.number(),
    language: v.string(),
    /** The media entry the project belonged to. */
    media: v.object({ path: v.string(), type: v.string(), id: v.number() }),
    deleted: v.literal(true),
    /** The audit log entry that keeps the deleted project. */
    audit_id: v.string(),
    replayed: v.boolean(),
  }),
  handler: async ({ event, auth, params, idempotencyKey }) => {
    if (idempotencyKey === null)
      throw new ApiError(500, "internal_error", "Internal server error.");
    const { data, error } = await (event.context.supabaseAdmin || useSupabaseAdmin(event)).rpc(
      "api_delete_dubbing_project",
      {
        p_actor_id: auth.userId,
        p_request_id: idempotencyKey,
        p_project_id: params.projectId,
      },
    );
    if (error) {
      switch (errorCode(error)) {
        case "42501":
          throw new ApiError(403, "forbidden", "Not allowed to delete dubbing projects.");
        case "P0002":
          throw new ApiError(404, "not_found", "Dubbing project not found.");
        case "55006":
          throw new ApiError(
            409,
            "project_not_empty",
            "The project still has credits, crew assignments or attachments; remove them first.",
          );
        case "23505":
        case "40001":
        case "40P01":
          throw new ApiError(
            409,
            "conflict",
            "The idempotency key was reused for a different request; use a new key.",
          );
        case "22023":
        case "22P02":
        case "22003":
          throw new ApiError(400, "invalid_request", "The project deletion is invalid.");
        default:
          console.error("api_delete_dubbing_project failed", errorCode(error));
          throw new ApiError(500, "internal_error", "Internal server error.");
      }
    }
    const result = v.parse(DeleteResult, data);
    const segment = segmentOf(result.media.kind);
    if (!segment) throw new Error("Dubbing project has an unsupported media reference");
    if (!result.replayed) {
      notifyCreditChange(event, auth.userId, {
        entityId: `${result.media.kind}/${result.media.content_id}`,
        detail: `Dubbing project deleted · ${result.language}`,
        path: sitePath(segment, result.media.content_id),
      });
    }
    return {
      id: result.id,
      language: result.language,
      media: {
        path: apiMediaPath(segment, result.media.content_id),
        type: segment,
        id: result.media.content_id,
      },
      deleted: true as const,
      audit_id: result.audit_id,
      replayed: result.replayed,
    };
  },
});

export default route.handler;
