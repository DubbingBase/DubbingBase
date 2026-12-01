import { PICTURE_LICENSE_CODES, type PictureCredit, type Tables } from "@app/shared-logic";
import * as v from "valibot";
import type { useSupabaseAdmin } from "../db/client";
import { loadPictureCredits } from "../voice-actor-picture";

type VoiceActorRow = Tables<"voice_actors">;

/** The voice_actors columns the public API exposes; a name that is not a column fails to compile. */
const VOICE_ACTOR_FIELDS = [
  "id",
  "firstname",
  "lastname",
  "bio",
  "nationality",
  "date_of_birth",
  "awards",
  "years_active",
  "social_media_links",
  "profile_picture",
  "tmdb_id",
  "wikidata_id",
  "updated_at",
] as const satisfies readonly (keyof VoiceActorRow)[];

export const VOICE_ACTOR_COLUMNS = VOICE_ACTOR_FIELDS.join(", ");

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export const Json: v.GenericSchema<JsonValue> = v.lazy(() =>
  v.union([
    v.string(),
    v.number(),
    v.boolean(),
    v.null(),
    v.array(Json),
    v.record(v.string(), Json),
  ]),
);

/**
 * One schema per exposed column, each checked against that column's type in the generated
 * database types: a missing, extra or mistyped entry fails to compile.
 */
const voiceActorShape = {
  id: v.number(),
  firstname: v.string(),
  lastname: v.string(),
  bio: v.nullable(v.string()),
  nationality: v.nullable(v.string()),
  date_of_birth: v.nullable(v.string()),
  awards: v.nullable(v.string()),
  years_active: v.nullable(v.string()),
  social_media_links: v.nullable(Json),
  profile_picture: v.nullable(v.string()),
  tmdb_id: v.nullable(v.number()),
  wikidata_id: v.nullable(v.string()),
  updated_at: v.nullable(v.string()),
} satisfies { [K in (typeof VOICE_ACTOR_FIELDS)[number]]: v.GenericSchema<VoiceActorRow[K]> };

/** Credit for `profile_picture`; null when the picture has none (pictures uploaded before credits existed). */
export const PictureCreditSchema = v.nullable(
  v.object({
    author: v.string(),
    source_url: v.nullable(v.string()),
    license: v.picklist(PICTURE_LICENSE_CODES),
  }),
);

/** A voice actor row as read from the database, before its picture credit is added. */
export const VoiceActorRecord = v.object(voiceActorShape);

/** A voice actor as the API returns it. */
export const VoiceActor = v.object({ ...voiceActorShape, picture_credit: PictureCreditSchema });

/** Adds each row's picture credit, read from the `images` table in one query. */
export async function withPictureCredits<T extends { profile_picture: string | null }>(
  supabase: ReturnType<typeof useSupabaseAdmin>,
  rows: readonly T[],
) {
  const credits = await loadPictureCredits(
    supabase,
    rows.map((row) => row.profile_picture),
  );
  return rows.map((row) => attachCredit(row, credits));
}

/** Adds one row's picture credit. */
export async function withPictureCredit<T extends { profile_picture: string | null }>(
  supabase: ReturnType<typeof useSupabaseAdmin>,
  row: T,
) {
  return attachCredit(row, await loadPictureCredits(supabase, [row.profile_picture]));
}

function attachCredit<T extends { profile_picture: string | null }>(
  row: T,
  credits: ReadonlyMap<string, PictureCredit>,
) {
  const credit = row.profile_picture ? credits.get(row.profile_picture) : undefined;
  return {
    ...row,
    picture_credit: credit
      ? { author: credit.author, source_url: credit.sourceUrl, license: credit.license }
      : null,
  };
}

/**
 * Columns a client may change. The picture and its credit change only through `POST …/picture`, which stores
 * them together; workflow `status` changes are deliberately not exposed.
 */
const EDITABLE_FIELDS = [
  "firstname",
  "lastname",
  "bio",
  "nationality",
  "date_of_birth",
  "awards",
  "years_active",
  "social_media_links",
  "tmdb_id",
  "wikidata_id",
] as const satisfies readonly (keyof VoiceActorRow)[];

/** One validator per editable column, each accepting only values the column can store. */
const editableShape = {
  firstname: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
  lastname: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
  bio: v.nullable(v.pipe(v.string(), v.maxLength(10_000))),
  nationality: v.nullable(v.pipe(v.string(), v.maxLength(200))),
  date_of_birth: v.nullable(v.pipe(v.string(), v.isoDate())),
  awards: v.nullable(v.pipe(v.string(), v.maxLength(5_000))),
  years_active: v.nullable(v.pipe(v.string(), v.maxLength(200))),
  social_media_links: v.nullable(Json),
  tmdb_id: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))),
  wikidata_id: v.nullable(v.pipe(v.string(), v.regex(/^Q\d+$/))),
} satisfies { [K in (typeof EDITABLE_FIELDS)[number]]: v.GenericSchema<VoiceActorRow[K]> };

export const VoiceActorUpdates = v.pipe(
  v.partial(v.strictObject(editableShape)),
  v.check((updates) => Object.keys(updates).length > 0, "at least one field is required"),
);

/** A positive id from a path or cursor, rejected when `Number` could not hold it exactly. */
export const positiveId = v.pipe(
  v.string(),
  v.regex(/^[1-9]\d{0,15}$/, "must be a positive integer"),
  v.transform(Number),
  v.safeInteger("must be a safe integer"),
);
