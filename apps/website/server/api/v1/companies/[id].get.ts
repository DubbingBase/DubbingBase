import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { ApiError } from "../../../utils/api-v1/errors";
import { CompanyDetail } from "../../../utils/api-v1/companies";
import { STUDIO_DETAIL_COLUMNS } from "../../../utils/api-v1/studios";
import { positiveId } from "../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../utils/db/client";

export const route = defineApiRoute({
  summary: "Get a company",
  description:
    "The whole company, including `description`, `logo_url` and `social_media_links`, which `GET /companies` leaves out. " +
    "An uploaded logo reads as its path in the `studio_logos` storage bucket, not as a URL.",
  tags: ["Projects"],
  scope: "credits:read",
  params: v.object({ id: positiveId }),
  query: v.object({}),
  notFound: "Company not found.",
  response: CompanyDetail,
  handler: async ({ event, params }) => {
    const { data, error } = await useSupabaseAdmin(event)
      .from("companies")
      .select(`${STUDIO_DETAIL_COLUMNS}, roles`)
      .eq("id", params.id)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new ApiError(404, "not_found", "Company not found.");
    return v.parse(CompanyDetail, data);
  },
});

export default route.handler;
