import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { ApiError } from "../../../utils/api-v1/errors";
import { STUDIO_DETAIL_COLUMNS, StudioDetail } from "../../../utils/api-v1/studios";
import { positiveId } from "../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../utils/db/client";

export const route = defineApiRoute({
  summary: "Get a studio",
  description:
    "The whole studio, including `description`, `logo_url` and `social_media_links`, which `GET /studios` leaves out. " +
    "An uploaded logo reads as its path in the `studio_logos` storage bucket, not as a URL.",
  tags: ["Projects"],
  scope: "credits:read",
  params: v.object({ id: positiveId }),
  query: v.object({}),
  notFound: "Studio not found.",
  response: StudioDetail,
  handler: async ({ event, params }) => {
    const { data, error } = await useSupabaseAdmin(event)
      .from("companies")
      .select(STUDIO_DETAIL_COLUMNS)
      .eq("id", params.id)
      .contains("roles", ["studio"])
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new ApiError(404, "not_found", "Studio not found.");
    return v.parse(StudioDetail, data);
  },
});

export default route.handler;
