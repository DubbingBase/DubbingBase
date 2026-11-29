import * as v from "valibot";
import { Assignment } from "../../../../../utils/api-v1/crew";
import { defineApiRoute } from "../../../../../utils/api-v1/define";
import { ApiError } from "../../../../../utils/api-v1/errors";
import { positiveId } from "../../../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../../../utils/db/client";

const SyncResult = v.object({
  dry_run: v.boolean(),
  data: v.array(v.object({ ...Assignment.entries, action: v.picklist(["create", "unchanged"]) })),
});

const ConflictResult = v.object({
  conflicts: v.array(
    v.object({
      job_id: v.number(),
      current_assignments: v.array(v.object({ id: v.number(), ...Assignment.entries })),
    }),
  ),
});

export const route = defineApiRoute({
  summary: "Sync a dubbing project's crew",
  description:
    "Assign up to 50 distinct jobs. Existing assignments for omitted jobs are preserved. " +
    "A different person or multiple existing assignments for a requested job rejects the entire batch.",
  tags: ["Projects"],
  scope: "credits:create",
  params: v.object({ projectId: positiveId }),
  query: v.object({
    /** Use true to validate and preview each assignment without writing. */
    dry_run: v.optional(v.picklist(["true", "false"]), "false"),
  }),
  body: v.strictObject({
    assignments: v.pipe(
      v.array(Assignment),
      v.minLength(1),
      v.maxLength(50),
      v.check(
        (assignments) =>
          new Set(assignments.map(({ job_id }) => job_id)).size === assignments.length,
        "job_id must be unique within the batch",
      ),
    ),
  }),
  notFound: "Dubbing project not found.",
  conflict:
    "A requested job has conflicting current assignments. The error lists them in conflicts.",
  response: SyncResult,
  handler: async ({ event, auth, params, query, body }) => {
    const { data, error } = await useSupabaseAdmin(event).rpc("api_sync_dubbing_project_crew", {
      p_actor_id: auth.userId,
      p_project_id: params.projectId,
      p_assignments: body.assignments,
      p_dry_run: query.dry_run === "true",
    });
    if (error) {
      switch (error.code) {
        case "42501":
          throw new ApiError(403, "forbidden", "Not allowed to sync project crew.");
        case "P0002":
          throw new ApiError(404, "not_found", "Dubbing project not found.");
        case "23503":
          throw new ApiError(400, "invalid_request", "A crew job or person does not exist.");
        case "22023":
          throw new ApiError(400, "invalid_request", "Invalid or duplicate crew assignment.");
        case "40001":
        case "40P01":
          throw new ApiError(409, "conflict", "The project changed concurrently. Retry the batch.");
        default:
          throw error;
      }
    }

    const result = v.parse(v.union([SyncResult, ConflictResult]), data);
    if ("conflicts" in result) {
      throw new ApiError(
        409,
        "crew_assignment_conflict",
        "A requested job already has a different person or multiple crew members assigned.",
        {},
        result,
      );
    }
    return result;
  },
});

export default route.handler;
