import * as v from "valibot";
import { defineApiRoute } from "../../../utils/api-v1/define";
import { errorCode, notifyCreditChange } from "../../../utils/api-v1/credits";
import { ApiError } from "../../../utils/api-v1/errors";
import { CompanyBody } from "../../../utils/api-v1/companies";
import { Studio } from "../../../utils/api-v1/studios";
import { useSupabaseAdmin } from "../../../utils/db/client";

const Created = v.object({
  created: v.boolean(),
  replayed: v.boolean(),
  studio_id: v.nullable(v.number()),
  duplicates: v.array(Studio),
});

export const route = defineApiRoute({
  summary: "Create a company",
  description:
    "Creates a company: a dubbing studio, a toy maker, a publisher. `name` and `roles` (`studio`, `manufacturer`, `publisher`) are required; " +
    "the other fields are those of `POST /studios`. A logo is not a field here: upload it afterwards with `POST /companies/{id}/logo`. " +
    "Search with `GET /companies?q=` first: a name that matches an existing company, whatever its roles, is refused with `409 duplicate_candidate` and the matches; " +
    "add the missing role to it with `PATCH /companies/{id}`. Retrying with the same Idempotency-Key returns the original creation.",
  tags: ["Projects"],
  scope: "companies:create",
  idempotent: true,
  params: v.object({}),
  query: v.object({}),
  body: CompanyBody,
  response: v.object({
    path: v.string(),
    company_id: v.number(),
    /** True when this idempotency key already created the company. */
    replayed: v.boolean(),
  }),
  handler: async ({ event, auth, body, idempotencyKey }) => {
    if (idempotencyKey === null)
      throw new ApiError(500, "internal_error", "Internal server error.");
    const { data, error } = await (event.context.supabaseAdmin || useSupabaseAdmin(event)).rpc(
      "api_create_company",
      { p_actor_id: auth.userId, p_request_id: idempotencyKey, p_updates: body },
    );
    if (error) {
      switch (errorCode(error)) {
        case "42501":
          throw new ApiError(403, "forbidden", "Not allowed to create companies.");
        case "22023":
          throw new ApiError(422, "invalid_request", "The company fields are invalid.");
        case "23505":
          throw new ApiError(409, "conflict", "That company already exists or the key was reused.");
        default:
          console.error("api_create_company failed", errorCode(error));
          throw new ApiError(500, "internal_error", "Internal server error.");
      }
    }
    const result = v.parse(Created, data);
    if (result.studio_id === null) {
      throw new ApiError(
        409,
        "duplicate_candidate",
        "A company with this name already exists; use it.",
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
        detail: "Company created",
        path: `/studio/${result.studio_id}`,
      });
    }
    return {
      path: `/studio/${result.studio_id}`,
      company_id: result.studio_id,
      replayed: result.replayed,
    };
  },
});

export default route.handler;
