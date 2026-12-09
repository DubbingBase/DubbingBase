import * as v from "valibot";
import { MergeApplyInput, VoiceActorMergeReceipt } from "../../../../../shared/voice-actor-merge";
import { defineApiRoute } from "../../../../utils/api-v1/define";
import { ApiError } from "../../../../utils/api-v1/errors";
import { positiveId } from "../../../../utils/api-v1/voice-actors";
import { notifyCreditChange } from "../../../../utils/api-v1/credits";
import { applyVoiceActorMerge } from "../../../../utils/voice-actor-merge";

export const route = defineApiRoute({
  summary: "Merge duplicate voice actors into a survivor",
  description:
    "Use a fresh merge preview for the exact same actor IDs. Send the source actor ID for every conflicting field and a reason. Preview blockers must be resolved first. Reuse the same Idempotency-Key and body when retrying.",
  tags: ["Voice actors"],
  scope: "voice-actors:merge",
  idempotent: "required",
  conflict:
    "The preview became stale, the merge is blocked, or the key was used with a different payload.",
  unprocessable:
    "A conflicting field is missing a source or a source was not offered in the preview.",
  params: v.object({ id: positiveId }),
  query: v.object({}),
  body: MergeApplyInput,
  response: VoiceActorMergeReceipt,
  handler: async ({ event, auth, params, body, idempotencyKey }) => {
    if (!idempotencyKey) throw new ApiError(400, "invalid_request", "Idempotency-Key is required.");
    const receipt = await applyVoiceActorMerge(
      event,
      auth.userId,
      idempotencyKey,
      params.id,
      body,
      "api",
    );
    if (!receipt.replayed) {
      notifyCreditChange(event, auth.userId, {
        entity: "voice actor",
        entityId: receipt.keepId,
        path: `/voice-actor/${receipt.keepId}`,
        detail: "Voice actor profiles merged",
        context: `${receipt.mergedCount} duplicate profiles merged into this profile`,
      });
    }
    return receipt;
  },
});

export default route.handler;
