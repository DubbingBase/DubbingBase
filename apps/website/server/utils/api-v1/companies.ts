import type { Tables } from "@app/shared-logic";
import * as v from "valibot";

type CompanyRow = Tables<"companies">;

/** The companies columns the public API exposes; a name that is not a column fails to compile. */
export const COMPANY_COLUMNS = (
  [
    "id",
    "name",
    "country",
    "city",
    "website_url",
    "description",
    "logo_url",
    "social_media_links",
  ] as const satisfies readonly (keyof CompanyRow)[]
).join(", ");

export const Company = v.object({
  id: v.number(),
  name: v.string(),
  country: v.nullable(v.string()),
  city: v.nullable(v.string()),
  website_url: v.nullable(v.string()),
  description: v.nullable(v.string()),
  logo_url: v.nullable(v.string()),
  social_media_links: v.nullable(v.record(v.string(), v.unknown())),
});
