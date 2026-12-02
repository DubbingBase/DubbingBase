import * as v from "valibot";
import { defineApiRoute } from "../../../../utils/api-v1/define";
import { ApiError } from "../../../../utils/api-v1/errors";
import { positiveId } from "../../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../../utils/db/client";

const identityFields = ["tmdb_id", "wikidata_id", "date_of_birth"] as const;
const response = v.object({
  actorId: v.number(),
  candidates: v.array(
    v.object({
      id: v.number(),
      firstname: v.string(),
      lastname: v.string(),
      tmdb_id: v.nullable(v.number()),
      wikidata_id: v.nullable(v.string()),
      date_of_birth: v.nullable(v.string()),
      matches: v.array(v.picklist(["same_normalized_name", "overlapping_name", ...identityFields])),
      conflicts: v.array(v.picklist(identityFields)),
    }),
  ),
  truncated: v.boolean(),
});

export const route = defineApiRoute({
  summary: "Find possible duplicates of a voice actor",
  description:
    "Returns direct name and external-ID matches with identity evidence and disagreements. Profiles with different known birth dates are excluded. The results are candidates for review.",
  tags: ["Voice actors"],
  scope: "voice-actors:read",
  params: v.object({ id: positiveId }),
  query: v.object({ limit: v.optional(v.pipe(positiveId, v.maxValue(50)), "20") }),
  notFound: "The voice actor does not exist.",
  response,
  handler: async ({ event, params, query }) => {
    const { data, error } = await useSupabaseAdmin(event).rpc(
      "find_voice_actor_duplicate_candidates",
      {
        p_id: params.id,
        p_limit: query.limit,
      },
    );
    if (error?.code === "P0002") throw new ApiError(404, "not_found", "Voice actor not found.");
    if (error) throw error;
    return v.parse(response, data);
  },
});

export default route.handler;
