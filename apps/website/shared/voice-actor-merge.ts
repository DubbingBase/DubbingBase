import * as v from "valibot";
import { PICTURE_LICENSE_CODES } from "@app/shared-logic";

export const VoiceActorMergeId = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const duplicateIds = v.pipe(
  v.array(VoiceActorMergeId),
  v.minLength(1),
  v.maxLength(19),
  v.check((ids) => new Set(ids).size === ids.length, "Duplicate IDs must be distinct."),
);

export const MergePreviewInput = v.strictObject({ duplicateIds });
export const MergeField = v.picklist([
  "firstname",
  "lastname",
  "bio",
  "nationality",
  "date_of_birth",
  "tmdb_id",
  "wikidata_id",
  "awards",
  "years_active",
  "social_media_links",
  "profile_picture",
]);

export const MergeApplyInput = v.strictObject({
  duplicateIds,
  previewToken: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
  fieldSources: v.partial(v.strictObject(v.entriesFromList(MergeField.options, VoiceActorMergeId))),
  reason: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(1000)),
});

export const MergePicture = v.object({
  path: v.string(),
  credit: v.nullable(
    v.object({
      author: v.string(),
      sourceUrl: v.nullable(v.string()),
      license: v.picklist(PICTURE_LICENSE_CODES),
    }),
  ),
});

const mergeEffects = v.object({
  creditsToMove: v.number(),
  creditsToConsolidate: v.number(),
  creditConflicts: v.number(),
});

export const VoiceActorMergePreview = v.object({
  keepId: VoiceActorMergeId,
  previewToken: v.string(),
  actors: v.array(v.object({ id: VoiceActorMergeId, firstname: v.string(), lastname: v.string() })),
  fields: v.array(
    v.object({
      field: MergeField,
      conflict: v.boolean(),
      options: v.array(v.object({ actorId: VoiceActorMergeId, value: v.unknown() })),
    }),
  ),
  effects: mergeEffects,
  blockers: v.array(
    v.picklist(["credit_metadata_conflict", "profile_claim_transfer", "external_id_conflict"]),
  ),
});

export const VoiceActorMergeReceipt = v.object({
  keepId: VoiceActorMergeId,
  mergedIds: v.array(VoiceActorMergeId),
  mergedCount: v.number(),
  auditId: v.string(),
  effects: mergeEffects,
  replayed: v.boolean(),
});

export type VoiceActorMergePreview = v.InferOutput<typeof VoiceActorMergePreview>;
export type VoiceActorMergeReceipt = v.InferOutput<typeof VoiceActorMergeReceipt>;
export type VoiceActorMergeApplyInput = v.InferOutput<typeof MergeApplyInput>;
