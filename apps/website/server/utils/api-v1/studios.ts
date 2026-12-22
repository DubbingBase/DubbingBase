import type { Tables } from "@app/shared-logic";
import * as v from "valibot";

type StudioRow = Tables<"studios">;

/** The studios columns the public API exposes; a name that is not a column fails to compile. */
const STUDIO_FIELDS = [
  "id",
  "name",
  "country",
  "city",
  "website_url",
] as const satisfies readonly (keyof StudioRow)[];

export const STUDIO_COLUMNS = STUDIO_FIELDS.join(", ");

export const StudioRecord = v.object({
  id: v.number(),
  name: v.string(),
  country: v.nullable(v.string()),
  city: v.nullable(v.string()),
  website_url: v.nullable(v.string()),
});

export const Studio = StudioRecord;
