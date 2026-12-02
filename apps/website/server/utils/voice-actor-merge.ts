import { type H3Event } from "h3";
import * as v from "valibot";
import {
  type VoiceActorMergeApplyInput,
  VoiceActorMergePreview,
  VoiceActorMergeReceipt,
} from "../../shared/voice-actor-merge";
import { ApiError } from "./api-v1/errors";
import { useSupabaseAdmin } from "./db/client";

function mergeError(error: { code: string; message: string }): ApiError {
  switch (error.code) {
    case "22023":
      return new ApiError(400, "invalid_request", error.message);
    case "P0002":
      return new ApiError(404, "not_found", error.message);
    case "42501":
      return new ApiError(403, "forbidden", "An active administrator is required.");
    case "PT412":
      return new ApiError(
        409,
        "stale_merge_preview",
        "The merge preview changed. Refresh it before merging.",
      );
    case "PT409":
      return new ApiError(409, "merge_blocked", "Resolve the blockers shown in the merge preview.");
    case "PT422":
      return new ApiError(422, "invalid_field_sources", error.message);
    case "PT423":
      return new ApiError(
        409,
        "idempotency_key_reused",
        "The key was already used for a different merge.",
      );
    case "23505":
      return new ApiError(
        409,
        "merge_conflict",
        "The selected values conflict with an existing record.",
      );
    default:
      console.error("Voice actor merge RPC failed", error.code);
      return new ApiError(500, "internal_error", "The voice actor merge could not be completed.");
  }
}

export async function previewVoiceActorMerge(
  event: H3Event,
  keepId: number,
  duplicateIds: number[],
) {
  const { data, error } = await useSupabaseAdmin(event).rpc("preview_voice_actor_merge", {
    p_keep_id: keepId,
    p_other_ids: duplicateIds,
  });
  if (error) throw mergeError(error);
  return v.parse(VoiceActorMergePreview, data);
}

export async function applyVoiceActorMerge(
  event: H3Event,
  userId: string,
  requestId: string,
  keepId: number,
  input: VoiceActorMergeApplyInput,
  origin: "api" | "website",
) {
  const { data, error } = await useSupabaseAdmin(event).rpc("apply_voice_actor_merge", {
    p_user_id: userId,
    p_request_id: requestId,
    p_keep_id: keepId,
    p_other_ids: input.duplicateIds,
    p_preview_token: input.previewToken,
    p_field_sources: input.fieldSources,
    p_reason: input.reason,
    p_origin: origin,
  });
  if (error) throw mergeError(error);
  return v.parse(VoiceActorMergeReceipt, data);
}
