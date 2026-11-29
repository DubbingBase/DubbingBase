import * as v from "valibot";
import { CrewCredit } from "../../../../../utils/api-v1/crew";
import { defineApiRoute } from "../../../../../utils/api-v1/define";
import { ApiError } from "../../../../../utils/api-v1/errors";
import { positiveId } from "../../../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../../../utils/db/client";

export const route = defineApiRoute({
  summary: "List a dubbing project's crew",
  tags: ["Projects"],
  scope: "credits:read",
  params: v.object({ projectId: positiveId }),
  query: v.object({}),
  notFound: "Dubbing project not found.",
  response: v.object({ data: v.array(CrewCredit) }),
  handler: async ({ event, params }) => {
    const { data, error } = await useSupabaseAdmin(event)
      .from("dubbing_projects")
      .select(
        "crew:dubbing_project_crew(id, job_id, person_id, job:jobs(id, name), person:voice_actors(id, firstname, lastname))",
      )
      .eq("id", params.projectId)
      .order("job_id", { referencedTable: "crew" })
      .order("id", { referencedTable: "crew" })
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new ApiError(404, "not_found", "Dubbing project not found.");
    return { data: v.parse(v.array(CrewCredit), data.crew) };
  },
});

export default route.handler;
