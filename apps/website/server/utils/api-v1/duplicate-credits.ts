import * as v from "valibot";
import { type DuplicateWorkPageOutput } from "../work-duplicates";
import { performanceSchema, segmentOf, apiMediaPath } from "./media";

/** A credit ID in a JSON body. */
const creditId = v.pipe(v.number(), v.safeInteger(), v.minValue(1));

/** The credit fields a merge can set on the credit that is kept; omitted fields keep its value. */
export const DuplicateCreditUpdates = v.strictObject({
  performance: v.optional(v.nullable(performanceSchema)),
  status: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(200)))),
  reviewed_status: v.optional(v.nullable(v.picklist(["waiting", "accepted", "rejected"]))),
  note: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(5000)))),
  character_name: v.optional(
    v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300))),
  ),
});

export const DuplicateCreditsMergeInput = v.strictObject({
  /** The credit that survives. It must be one of `credit_ids`. */
  canonical_id: creditId,
  /** Every credit of the duplicate group as listed, the survivor included: a partial group is refused. */
  credit_ids: v.pipe(v.array(creditId), v.minLength(2), v.maxLength(100)),
  updates: v.optional(DuplicateCreditUpdates, {}),
});

export const DuplicateCreditsMergeReceipt = v.object({
  canonical_id: v.number(),
  merged_ids: v.array(v.number()),
  /** Votes now on the surviving credit. */
  preserved_votes: v.number(),
  /** Votes dropped because one user had voted on several of the merged credits (the latest is kept). */
  collapsed_votes: v.number(),
});

const nullableNumber = v.nullable(v.number());
const nullableString = v.nullable(v.string());

export const DuplicateCreditGroup = v.object({
  /** Stable while the group exists (its lowest credit ID); doubles as the paging cursor. */
  id: v.number(),
  size: v.number(),
  project_id: v.number(),
  language: nullableString,
  /** API path of the media, or null for a media type the API does not serve. */
  media_path: nullableString,
  voice_actor: v.nullable(
    v.object({ id: v.number(), firstname: v.string(), lastname: v.string(), path: v.string() }),
  ),
  actor_id: nullableNumber,
  /** What makes these credits one role: a linked character, or the normalised role name. */
  role_key: v.string(),
  credits: v.array(
    v.object({
      id: v.number(),
      character_name: nullableString,
      performance: nullableString,
      status: nullableString,
      reviewed_status: nullableString,
      note: nullableString,
      game_character_id: nullableString,
      movie_character_id: nullableString,
      show_character_id: nullableString,
      votes: v.object({ total: v.number(), up: v.number(), down: v.number() }),
      created_at: nullableString,
      updated_at: v.string(),
    }),
  ),
});

export type DuplicateCreditGroupOutput = v.InferOutput<typeof DuplicateCreditGroup>;

export function toDuplicateCreditGroups(
  page: DuplicateWorkPageOutput,
): DuplicateCreditGroupOutput[] {
  return page.items.map((group) => {
    const segment = segmentOf(group.project.contentType);
    const voiceActor = group.works.find((work) => work.voiceActor)?.voiceActor ?? null;
    return {
      id: group.groupId,
      size: group.groupSize,
      project_id: group.project.id,
      language: group.project.language,
      media_path: segment ? apiMediaPath(segment, group.project.contentId) : null,
      voice_actor: voiceActor
        ? {
            id: voiceActor.id,
            firstname: voiceActor.firstName,
            lastname: voiceActor.lastName,
            path: `/api/v1/voice-actors/${voiceActor.id}`,
          }
        : null,
      actor_id: group.identity.actorId,
      role_key: group.identity.roleKey,
      credits: group.works.map((work) => ({
        id: work.id,
        character_name: work.character_name,
        performance: work.performance,
        status: work.status,
        reviewed_status: work.reviewed_status,
        note: work.note,
        game_character_id: work.game_character_id,
        movie_character_id: work.movie_character_id,
        show_character_id: work.show_character_id,
        votes: { total: work.voteCount, up: work.upVotes, down: work.downVotes },
        created_at: work.created_at,
        updated_at: work.updated_at,
      })),
    };
  });
}
