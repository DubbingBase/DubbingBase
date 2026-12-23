import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { errorCode, notifyCreditChange } from "../../../utils/api-v1/credits";
import { ApiError } from "../../../utils/api-v1/errors";
import { CompanyOnProject, Project, toProject } from "../../../utils/api-v1/projects";
import { mediaLabel, sitePath } from "../../../utils/api-v1/media";
import { useSupabaseAdmin } from "../../../utils/db/client";
import { positiveId } from "../../../utils/api-v1/voice-actors";

const Status = v.picklist(["validated", "pending", "draft"]);
const Update = v.pipe(
  v.strictObject({
    status: v.optional(Status),
    studio_id: v.optional(
      v.nullable(
        v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(Number.MAX_SAFE_INTEGER)),
      ),
    ),
    companies: v.optional(v.pipe(v.array(CompanyOnProject), v.maxLength(20))),
  }),
  v.check((updates) => Object.keys(updates).length > 0, "send status, studio_id and/or companies"),
  v.check(
    (updates) => updates.companies === undefined || updates.studio_id === undefined,
    "send studio_id or companies, not both",
  ),
);

const UpdateResult = v.object({
  id: v.number(),
  language: v.string(),
  studio_id: v.nullable(v.number()),
  companies: v.array(CompanyOnProject),
  status: v.nullable(v.string()),
  replayed: v.boolean(),
  changed: v.boolean(),
  media: v.object({ kind: v.string(), content_id: v.number() }),
});

export const route = defineApiRoute({
  summary: "Change a project's status and/or companies",
  description:
    "Only status, studio_id and companies are editable. Status accepts validated, pending, or draft. `companies` replaces the whole list of companies on the project, each with its role there (studio, manufacturer, publisher); the first `studio` becomes `studio_id`. `studio_id` changes the main dubbing studio only and keeps the other companies; it must name an existing company or be null. Send one of the two, not both. Sending the same values is safe and does not change the project timestamp. Retrying with the same Idempotency-Key replays the audited result; a later project edit makes the retry conflict.",
  tags: ["Projects"],
  scope: "credits:update",
  idempotent: true,
  params: v.object({ projectId: positiveId }),
  query: v.object({}),
  body: Update,
  notFound: "Dubbing project not found.",
  response: v.object({ ...Project.entries, replayed: v.boolean() }),
  handler: async ({ event, auth, params, body, idempotencyKey }) => {
    if (idempotencyKey === null)
      throw new ApiError(500, "internal_error", "Internal server error.");
    const updates = {
      ...(body.status === undefined ? {} : { status: body.status }),
      ...(body.studio_id === undefined ? {} : { studio_id: body.studio_id }),
      ...(body.companies === undefined ? {} : { companies: body.companies }),
    };
    const { data, error } = await (event.context.supabaseAdmin || useSupabaseAdmin(event)).rpc(
      "api_update_dubbing_project",
      {
        p_actor_id: auth.userId,
        p_request_id: idempotencyKey,
        p_project_id: params.projectId,
        p_updates: updates,
      },
    );
    if (error) {
      switch (errorCode(error)) {
        case "42501":
          throw new ApiError(403, "forbidden", "Not allowed to update dubbing projects.");
        case "P0002":
          throw new ApiError(404, "not_found", "Dubbing project not found.");
        case "23505":
        case "55000":
        case "40001":
        case "40P01":
        case "PT409":
          throw new ApiError(
            409,
            "conflict",
            "The project changed or the idempotency key was reused; reload and retry.",
          );
        case "22023":
        case "23503":
        case "22P02":
        case "22003":
          throw new ApiError(400, "invalid_request", "The project update is invalid.");
        default:
          console.error("api_update_dubbing_project failed", errorCode(error));
          throw new ApiError(500, "internal_error", "Internal server error.");
      }
    }
    const result = v.parse(UpdateResult, data);
    const project = toProject(result);
    if (result.changed && !result.replayed) {
      notifyCreditChange(event, auth.userId, {
        entityId: result.id,
        subject: mediaLabel(project.media.type, result.media.content_id),
        media: { contentType: result.media.kind, contentId: result.media.content_id },
        detail: "Dubbing project updated",
        context: `${result.language} · ${Object.keys(updates)
          .map((field) => field.replace(/_/g, " "))
          .join(", ")}`,
        path: `${sitePath(project.media.type, result.media.content_id)}?dub=${result.id}`,
      });
    }
    return {
      ...project,
      replayed: result.replayed,
    };
  },
});

export default route.handler;
