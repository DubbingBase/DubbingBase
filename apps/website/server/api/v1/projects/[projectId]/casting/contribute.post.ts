import { getHeader } from "h3";
import * as v from "valibot";
import { defineApiRoute } from "../../../../../utils/api-v1/define";
import { ApiError } from "../../../../../utils/api-v1/errors";
import { positiveId } from "../../../../../utils/api-v1/voice-actors";
import { performanceSchema } from "../../../../../utils/api-v1/media";
import { useSupabaseAdmin } from "../../../../../utils/db/client";

const id = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(Number.MAX_SAFE_INTEGER));
const source_url = v.pipe(v.string(), v.maxLength(2048), v.url(), v.startsWith("https://"));
const role = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300));
const body = v.variant("operation", [
  v.strictObject({
    operation: v.literal("add"),
    source_url,
    voice_actor_id: id,
    character_name: role,
    performance: v.optional(performanceSchema),
  }),
  v.strictObject({
    operation: v.literal("correct"),
    source_url,
    work_id: id,
    expected_updated_at: v.pipe(v.string(), v.isoTimestamp()),
    character_name: v.optional(role),
    performance: v.optional(performanceSchema),
  }),
]);
const result = v.object({
  action: v.picklist(["add", "correct", "unchanged"]),
  work_id: v.nullable(id),
  preview: v.boolean(),
  replayed: v.boolean(),
});
export const route = defineApiRoute({
  summary: "Preview or apply one sourced casting contribution",
  description:
    "Adds a named role for a registered voice actor on an existing dubbing project, or corrects a named credit’s performance or unlinked role label. Never changes the performer on an existing credit, shared ordering or project settings. Preview is the default; send dry_run=false to write. Preview checks current targets without reserving them. A replay acknowledges the original request with action unchanged, or returns conflict if its target was removed. For corrections, pass the exact updated_at last read from the credit. The source URL is recorded, not fetched.",
  tags: ["Credits"],
  scope: "casting:contribute",
  idempotent: true,
  params: v.object({ projectId: positiveId }),
  query: v.object({ dry_run: v.optional(v.picklist(["true", "false"]), "true") }),
  body,
  response: result,
  handler: async ({ event, auth, params, query, body, idempotencyKey }) => {
    if (!idempotencyKey || (query.dry_run === "false" && !getHeader(event, "idempotency-key")))
      throw new ApiError(400, "invalid_request", "An Idempotency-Key is required.");
    const { data, error } = await useSupabaseAdmin(event).rpc("api_contribute_casting", {
      p_actor: auth.userId,
      p_token: auth.tokenId,
      p_project: params.projectId,
      p_request: idempotencyKey,
      p_body: body,
      p_preview: query.dry_run === "true",
    });
    if (error) {
      switch (error.code) {
        case "42501":
          throw new ApiError(403, "forbidden", "This credential cannot edit casting.");
        case "P0002":
          throw new ApiError(404, "not_found", "Project, credit or voice actor not found.");
        case "23505":
        case "55000":
        case "PT409":
        case "40001":
        case "40P01":
          throw new ApiError(
            409,
            "conflict",
            "The target is ambiguous, has changed, or this request key was already used.",
          );
        case "PT429":
          throw new ApiError(429, "rate_limited", "Hourly editorial limit reached.");
        case "22003":
        case "22023":
        case "23503":
        case "22P02":
        case "22007":
        case "22008":
          throw new ApiError(400, "invalid_request", "Invalid casting contribution.");
        default:
          throw error;
      }
    }
    return v.parse(result, data);
  },
});
export default route.handler;
