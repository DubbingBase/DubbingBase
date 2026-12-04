import { createError, type H3Event } from "h3";
import * as v from "valibot";
import { ApiError } from "./api-v1/errors";
import { useSupabaseAdmin } from "./db/client";

/**
 * Duplicate credits (`work` rows): scanning, merging and deleting. The admin routes and the public API
 * v1 routes both call these functions, so the two entry points cannot drift apart. They throw
 * `ApiError`; the admin routes turn it into an h3 error with `toAdminError`.
 */

const nullableNumber = v.nullable(v.number());
const nullableString = v.nullable(v.string());

const DuplicateWorkRow = v.object({
  id: v.number(),
  dubbing_project_id: v.number(),
  actor_id: nullableNumber,
  game_character_id: nullableString,
  movie_character_id: nullableString,
  show_character_id: nullableString,
  voice_actor_id: nullableNumber,
  character_name: nullableString,
  performance: nullableString,
  status: nullableString,
  reviewed_status: v.nullable(v.picklist(["waiting", "accepted", "rejected"])),
  note: nullableString,
  created_at: nullableString,
  created_by: nullableString,
  updated_at: v.string(),
  updated_by: nullableString,
  voteCount: v.number(),
  upVotes: v.number(),
  downVotes: v.number(),
  voiceActor: v.nullable(v.object({ id: v.number(), firstName: v.string(), lastName: v.string() })),
});

export const DuplicateWorkPage = v.object({
  items: v.array(
    v.object({
      groupId: v.number(),
      groupSize: v.number(),
      identity: v.object({
        dubbingProjectId: v.number(),
        actorId: nullableNumber,
        voiceActorId: nullableNumber,
        roleKey: v.string(),
      }),
      project: v.object({
        id: v.number(),
        contentId: v.number(),
        contentType: v.string(),
        language: nullableString,
      }),
      works: v.array(DuplicateWorkRow),
    }),
  ),
  nextCursor: nullableNumber,
  totalGroups: v.number(),
});

export type DuplicateWorkPageOutput = v.InferOutput<typeof DuplicateWorkPage>;

/** The fields a merge can set on the credit that is kept; omitted fields keep its value. */
export type WorkMergeUpdates = {
  performance?: string | null;
  status?: string | null;
  reviewed_status?: "waiting" | "accepted" | "rejected" | null;
  note?: string | null;
  character_name?: string | null;
};

const MergeResult = v.object({
  canonicalId: v.number(),
  mergedIds: v.array(v.number()),
  preservedVotes: v.number(),
  collapsedVotes: v.number(),
});

export type WorkMergeReceipt = v.InferOutput<typeof MergeResult>;

/** One page of duplicate groups, ordered by group ID; `after` is the previous page's `nextCursor`. */
export async function scanDuplicateWorkGroups(
  event: H3Event,
  after: number,
  limit: number,
): Promise<DuplicateWorkPageOutput> {
  const { data, error } = await useSupabaseAdmin(event).rpc("find_duplicate_work_groups", {
    p_after_group_id: after,
    p_limit: limit,
  });
  if (error) {
    console.error("Failed to scan duplicate work groups:", error.code);
    throw new ApiError(500, "internal_error", "Failed to scan duplicate work groups.");
  }
  return v.parse(DuplicateWorkPage, data);
}

/** Merges a whole duplicate group into `canonicalId` atomically. */
export async function mergeDuplicateWorks(
  event: H3Event,
  userId: string,
  canonicalId: number,
  workIds: number[],
  updates: WorkMergeUpdates,
): Promise<WorkMergeReceipt> {
  if (new Set(workIds).size !== workIds.length || !workIds.includes(canonicalId)) {
    throw new ApiError(
      400,
      "invalid_request",
      "workIds must list each credit once and include the credit to keep.",
    );
  }
  const { data, error } = await useSupabaseAdmin(event).rpc("merge_work_duplicates_atomic", {
    p_canonical_id: canonicalId,
    p_work_ids: workIds,
    p_updates: updates,
    p_admin_id: userId,
  });
  if (error?.code === "40001" || error?.code === "PT409") {
    throw new ApiError(
      409,
      "duplicate_group_changed",
      "This duplicate group changed. Reload it before merging.",
    );
  }
  if (error?.code === "22023" || error?.code === "23503" || error?.code === "23505") {
    throw new ApiError(422, "invalid_merge", "Invalid duplicate merge values.");
  }
  if (error) {
    console.error("Failed to merge duplicate work group:", error.code);
    throw new ApiError(500, "internal_error", "Failed to merge duplicate work group.");
  }
  return v.parse(MergeResult, data);
}

const DeleteResult = v.array(
  v.object({ work_id: v.number(), audit_log_id: v.string(), replayed: v.boolean() }),
);

export interface WorkDeleteReceipt {
  workId: number;
  auditId: string;
  replayed: boolean;
}

/**
 * Deletes one credit and its votes, audited. `expectedUpdatedAt` must be the credit's current
 * `updated_at` (a credit changed since it was read is refused); retrying with the same `requestId`
 * returns the original receipt.
 */
export async function deleteWorkCredit(
  event: H3Event,
  userId: string,
  requestId: string,
  workId: number,
  expectedUpdatedAt: string,
): Promise<WorkDeleteReceipt> {
  const { data, error } = await useSupabaseAdmin(event).rpc("delete_voice_actor_work_link", {
    p_user_id: userId,
    p_request_id: requestId,
    p_work_id: workId,
    p_expected_updated_at: expectedUpdatedAt,
  });
  if (error) {
    switch (error.code) {
      case "P0002":
        throw new ApiError(404, "not_found", "Credit not found.");
      case "42501":
        throw new ApiError(403, "forbidden", "This credit cannot be deleted by this account.");
      case "40001":
        throw new ApiError(
          412,
          "precondition_failed",
          "The credit changed since you read it; read it again and retry.",
        );
      case "23505":
        throw new ApiError(
          409,
          "idempotency_key_reused",
          "The key was already used for a different request.",
        );
      case "22023":
        throw new ApiError(400, "invalid_request", "Invalid credit deletion.");
      default:
        console.error("Failed to delete credit:", error.code);
        throw new ApiError(500, "internal_error", "Failed to delete the credit.");
    }
  }
  const [row] = v.parse(DeleteResult, data);
  if (!row) throw new ApiError(500, "internal_error", "Failed to delete the credit.");
  return { workId: row.work_id, auditId: row.audit_log_id, replayed: row.replayed };
}

/** Admin routes report errors as h3 errors; keeps the `DUPLICATE_GROUP_CHANGED` status message the page reads. */
export function toAdminError(error: unknown) {
  if (!(error instanceof ApiError)) return error;
  return createError({
    statusCode: error.status,
    statusMessage: error.code === "duplicate_group_changed" ? "DUPLICATE_GROUP_CHANGED" : undefined,
    message: error.message,
    data: { code: error.code },
  });
}
