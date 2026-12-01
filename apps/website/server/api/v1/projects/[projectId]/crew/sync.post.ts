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

export const route = defineApiRoute({
  summary: "Sync a dubbing project's crew",
  description:
    "Assign up to 50 (job, person) pairs. A job can have several people: a pair that is missing is created, " +
    "a pair that already exists is reported `unchanged`, and the same pair twice in one batch is rejected. " +
    "The sync never removes or replaces an assignment, so omitted jobs and other people are preserved.",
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
          new Set(assignments.map(({ job_id, person_id }) => `${job_id}:${person_id}`)).size ===
          assignments.length,
        "a (job_id, person_id) pair must be unique within the batch",
      ),
    ),
  }),
  notFound: "Dubbing project not found.",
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

    return v.parse(SyncResult, data);
  },
});

export default route.handler;
