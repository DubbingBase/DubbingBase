import type { Tables } from "@app/shared-logic";
import * as v from "valibot";

/** A studio is a company with the role `studio`. */
type StudioRow = Tables<"companies">;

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

const nullableText = (max: number) =>
  v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(max)));

/** An absolute http(s) URL without credentials, like the website's studio editor accepts. */
const httpUrl = v.nullable(
  v.pipe(
    v.string(),
    v.trim(),
    v.maxLength(2048),
    v.check((value) => {
      try {
        const url = new URL(value);
        return (
          (url.protocol === "http:" || url.protocol === "https:") &&
          url.username === "" &&
          url.password === ""
        );
      } catch {
        return false;
      }
    }, "must be an absolute http(s) URL"),
  ),
);

/**
 * Omitted fields stay out of the object, so the database leaves them empty. There is no `logo_url`:
 * a logo is only uploaded, with its credit, through `POST /studios/{id}/logo`.
 */
export const StudioBody = v.strictObject({
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
  description: v.optional(nullableText(10_000)),
  country: v.optional(nullableText(100)),
  city: v.optional(nullableText(200)),
  website_url: v.optional(httpUrl),
  social_media_links: v.optional(
    v.strictObject({
      twitter: v.optional(httpUrl),
      instagram: v.optional(httpUrl),
      tiktok: v.optional(httpUrl),
      facebook: v.optional(httpUrl),
    }),
  ),
});

export const STUDIO_DETAIL_COLUMNS = [
  ...STUDIO_FIELDS,
  ...(["description", "logo_url", "social_media_links"] as const satisfies (keyof StudioRow)[]),
].join(", ");

/** The whole studio, as a read or an update returns it. */
export const StudioDetail = v.object({
  ...StudioRecord.entries,
  description: v.nullable(v.string()),
  logo_url: v.nullable(v.string()),
  social_media_links: v.nullable(v.record(v.string(), v.unknown())),
});

/** A partial `StudioBody`: only the fields sent are changed. */
export const StudioUpdate = v.pipe(
  v.strictObject({ ...StudioBody.entries, name: v.optional(StudioBody.entries.name) }),
  v.check((updates) => Object.keys(updates).length > 0, "send at least one field"),
);
