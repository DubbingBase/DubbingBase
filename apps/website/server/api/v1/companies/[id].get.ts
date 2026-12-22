import * as v from "valibot";
import { Company, COMPANY_COLUMNS } from "../../../utils/api-v1/companies";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { ApiError } from "../../../utils/api-v1/errors";
import { apiMediaPath, MEDIA_TYPES, mediaSegment } from "../../../utils/api-v1/media";
import { positiveId } from "../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../utils/db/client";

export const route = defineApiRoute({
  summary: "Get a company",
  description:
    "The company and the media it creates or manufactures. " +
    "An uploaded logo reads as its path in the `studio_logos` storage bucket, not as a URL.",
  tags: ["Media"],
  scope: "credits:read",
  params: v.object({ id: positiveId }),
  query: v.object({}),
  notFound: "Company not found.",
  response: v.object({
    ...Company.entries,
    media: v.array(v.object({ type: mediaSegment, id: v.number(), path: v.string() })),
  }),
  handler: async ({ event, params }) => {
    const supabase = useSupabaseAdmin(event);
    const { data, error } = await supabase
      .from("companies")
      .select(COMPANY_COLUMNS)
      .eq("id", params.id)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new ApiError(404, "not_found", "Company not found.");
    const { data: links, error: linksError } = await supabase
      .from("media_companies")
      .select("media:media_id!inner(kind, content_id)")
      .eq("company_id", params.id)
      .order("media_id", { ascending: true });
    if (linksError) throw linksError;
    const media = (links ?? []).flatMap(({ media: { kind, content_id } }) =>
      mediaSegment.options
        .filter((segment) => MEDIA_TYPES[segment] === kind)
        .map((type) => ({ type, id: content_id, path: apiMediaPath(type, content_id) })),
    );
    return { ...v.parse(Company, data), media };
  },
});

export default route.handler;
