import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { errorCode, notifyCreditChange } from "../../../utils/api-v1/credits";
import { ApiError } from "../../../utils/api-v1/errors";
import { Studio, StudioBody } from "../../../utils/api-v1/studios";
import { useSupabaseAdmin } from "../../../utils/db/client";

const Created = v.object({
  created: v.boolean(),
  replayed: v.boolean(),
  studio_id: v.nullable(v.number()),
  duplicates: v.array(Studio),
});

export const route = defineApiRoute({
  summary: "Create a studio",
  description:
    "Creates a dubbing studio, then use its `studio_id` with `PATCH /projects/{projectId}`. " +
    "Only `name` is required; `description`, `country`, `city`, `website_url` (an http or https URL) and `social_media_links` (`twitter`, `instagram`, `tiktok`, `facebook`) are optional and left empty when omitted. " +
    "A logo is not a field here: upload it afterwards with `POST /studios/{id}/logo`. " +
    "Search with `GET /studios?q=` first: a name that matches an existing studio (ignoring case, accents and hyphens) is refused with `409 duplicate_candidate` and the matches, and cannot be forced. " +
    "Retrying with the same Idempotency-Key returns the original creation.",
  tags: ["Projects"],
  scope: "studios:create",
  idempotent: true,
  params: v.object({}),
  query: v.object({}),
  body: StudioBody,
  response: v.object({
    path: v.string(),
    studio_id: v.number(),
    /** True when this idempotency key already created the studio. */
    replayed: v.boolean(),
  }),
  handler: async ({ event, auth, body, idempotencyKey }) => {
    if (idempotencyKey === null)
      throw new ApiError(500, "internal_error", "Internal server error.");
    const { data, error } = await (event.context.supabaseAdmin || useSupabaseAdmin(event)).rpc(
      "api_create_studio",
      { p_actor_id: auth.userId, p_request_id: idempotencyKey, p_updates: body },
    );
    if (error) {
      switch (errorCode(error)) {
        case "42501":
          throw new ApiError(403, "forbidden", "Not allowed to create studios.");
        case "22023":
          throw new ApiError(422, "invalid_request", "The studio fields are invalid.");
        case "23505":
          throw new ApiError(409, "conflict", "That studio already exists or the key was reused.");
        default:
          console.error("api_create_studio failed", errorCode(error));
          throw new ApiError(500, "internal_error", "Internal server error.");
      }
    }
    const result = v.parse(Created, data);
    if (result.studio_id === null) {
      throw new ApiError(
        409,
        "duplicate_candidate",
        "A studio with this name already exists; use it.",
        {},
        {
          duplicates: result.duplicates.map((studio) => ({
            ...studio,
            path: `/api/v1/companies/${studio.id}`,
          })),
        },
      );
    }
    if (result.created) {
      notifyCreditChange(event, auth.userId, {
        entity: "studio",
        entityId: result.studio_id,
        subject: body.name,
        detail: "Studio created",
        path: `/studio/${result.studio_id}`,
      });
    }
    return {
      path: `/studio/${result.studio_id}`,
      studio_id: result.studio_id,
      replayed: result.replayed,
    };
  },
});

export default route.handler;
