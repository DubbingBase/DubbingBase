import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { errorCode, notifyCreditChange } from "../../../utils/api-v1/credits";
import { ApiError } from "../../../utils/api-v1/errors";
import { CompanyDetail, CompanyUpdate } from "../../../utils/api-v1/companies";
import { Studio } from "../../../utils/api-v1/studios";
import { positiveId } from "../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../utils/db/client";

const Updated = v.object({
  changed: v.boolean(),
  replayed: v.boolean(),
  record: v.nullable(CompanyDetail),
  duplicates: v.array(Studio),
});

export const route = defineApiRoute({
  summary: "Update a company",
  description:
    "Changes only the fields you send, among those of `POST /companies`; send at least one. `null` empties a field (`name` cannot be emptied). " +
    "`roles` replaces the whole list and cannot be empty. `social_media_links` is merged: networks you omit are kept, and `null` empties one network. " +
    "A new name that matches another company (ignoring case, accents and hyphens) is refused with `409 duplicate_candidate` and the matches, and nothing is written. " +
    "`logo_url` cannot be set here: upload the logo with `POST /companies/{id}/logo`. " +
    "Sending the stored values writes nothing (`changed` is false). Retrying with the same Idempotency-Key does not apply the update twice and returns the company as it is now.",
  tags: ["Projects"],
  scope: "companies:update",
  idempotent: true,
  params: v.object({ id: positiveId }),
  query: v.object({}),
  body: CompanyUpdate,
  notFound: "Company not found.",
  response: v.object({
    path: v.string(),
    /** False when the update matched the stored values and nothing was written. */
    changed: v.boolean(),
    /** True when this idempotency key was already applied. */
    replayed: v.boolean(),
    record: CompanyDetail,
  }),
  handler: async ({ event, auth, params, body, idempotencyKey }) => {
    if (idempotencyKey === null)
      throw new ApiError(500, "internal_error", "Internal server error.");
    const { data, error } = await (event.context.supabaseAdmin || useSupabaseAdmin(event)).rpc(
      "api_update_company",
      {
        p_actor_id: auth.userId,
        p_company_id: params.id,
        p_request_id: idempotencyKey,
        p_updates: body,
      },
    );
    if (error) {
      switch (errorCode(error)) {
        case "42501":
          throw new ApiError(403, "forbidden", "Not allowed to update companies.");
        case "P0002":
          throw new ApiError(404, "not_found", "Company not found.");
        case "22023":
          throw new ApiError(422, "invalid_request", "The company fields are invalid.");
        case "23505":
        case "40001":
        case "40P01":
          throw new ApiError(409, "conflict", "The company changed or the key was reused.");
        default:
          console.error("api_update_company failed", errorCode(error));
          throw new ApiError(500, "internal_error", "Internal server error.");
      }
    }
    const result = v.parse(Updated, data);
    if (result.record === null) {
      throw new ApiError(
        409,
        "duplicate_candidate",
        "Another company already has this name.",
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
        detail: "Company updated",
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
