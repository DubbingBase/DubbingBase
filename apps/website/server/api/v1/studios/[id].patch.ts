import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { errorCode, notifyCreditChange } from "../../../utils/api-v1/credits";
import { ApiError } from "../../../utils/api-v1/errors";
import { Studio, StudioDetail, StudioUpdate } from "../../../utils/api-v1/studios";
import { positiveId } from "../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../utils/db/client";

const Updated = v.object({
  changed: v.boolean(),
  replayed: v.boolean(),
  record: v.nullable(StudioDetail),
  duplicates: v.array(Studio),
});

export const route = defineApiRoute({
  summary: "Update a studio",
  description:
    "Changes only the fields you send, among those of `POST /studios`; send at least one. `null` empties a field (`name` cannot be emptied). " +
    "`social_media_links` is merged: networks you omit are kept, and `null` empties one network. " +
    "A new name that matches another studio (ignoring case, accents and hyphens) is refused with `409 duplicate_candidate` and the matches, and cannot be forced. " +
    "`logo_url` cannot be set here: upload the logo with `POST /studios/{id}/logo`. " +
    "Sending the stored values writes nothing (`changed` is false). Retrying with the same Idempotency-Key does not apply the update twice and returns the studio as it is now. " +
    "The response holds the whole studio.",
  tags: ["Projects"],
  scope: "studios:update",
  idempotent: true,
  params: v.object({ id: positiveId }),
  query: v.object({}),
  body: StudioUpdate,
  notFound: "Studio not found.",
  response: v.object({
    path: v.string(),
    /** False when the update matched the stored values and nothing was written. */
    changed: v.boolean(),
    /** True when this idempotency key was already applied. */
    replayed: v.boolean(),
    record: StudioDetail,
  }),
  handler: async ({ event, auth, params, body, idempotencyKey }) => {
    if (idempotencyKey === null)
      throw new ApiError(500, "internal_error", "Internal server error.");
    const supabase = event.context.supabaseAdmin || useSupabaseAdmin(event);
    const { data: studio, error: readError } = await supabase
      .from("companies")
      .select("id")
      .eq("id", params.id)
      .contains("roles", ["studio"])
      .maybeSingle();
    if (readError) throw readError;
    if (!studio) throw new ApiError(404, "not_found", "Studio not found.");
    const { data, error } = await supabase.rpc("api_update_studio", {
      p_actor_id: auth.userId,
      p_studio_id: params.id,
      p_request_id: idempotencyKey,
      p_updates: body,
    });
    if (error) {
      switch (errorCode(error)) {
        case "42501":
          throw new ApiError(403, "forbidden", "Not allowed to update studios.");
        case "P0002":
          throw new ApiError(404, "not_found", "Studio not found.");
        case "22023":
          throw new ApiError(422, "invalid_request", "The studio fields are invalid.");
        case "23505":
        case "40001":
        case "40P01":
          throw new ApiError(409, "conflict", "The studio changed or the key was reused.");
        default:
          console.error("api_update_studio failed", errorCode(error));
          throw new ApiError(500, "internal_error", "Internal server error.");
      }
    }
    const result = v.parse(Updated, data);
    if (result.record === null) {
      throw new ApiError(
        409,
        "duplicate_candidate",
        "Another studio already has this name.",
        {},
        {
          duplicates: result.duplicates.map((studio) => ({
            ...studio,
            path: `/api/v1/companies/${studio.id}`,
          })),
        },
      );
    }
    if (result.changed && !result.replayed) {
      notifyCreditChange(event, auth.userId, {
        entity: "studio",
        entityId: params.id,
        subject: result.record.name,
        detail: "Studio updated",
        context: Object.keys(body)
          .map((field) => field.replace(/_/g, " "))
          .join(", "),
        path: `/studio/${params.id}`,
      });
    }
    return {
      path: `/studio/${params.id}`,
      changed: result.changed,
      replayed: result.replayed,
      record: result.record,
    };
  },
});

export default route.handler;
