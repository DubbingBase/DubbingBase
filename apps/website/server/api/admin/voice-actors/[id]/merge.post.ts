import * as v from "valibot";
import { MergeApplyInput } from "../../../../../shared/voice-actor-merge";
import { positiveId } from "../../../../utils/api-v1/voice-actors";
import { ApiError } from "../../../../utils/api-v1/errors";
import { defineAdminHandler } from "../../../../utils/auth-handlers";
import { isUuid } from "../../../../utils/game-character-validation";
import { applyVoiceActorMerge } from "../../../../utils/voice-actor-merge";

export default defineAdminHandler(async (event, admin) => {
  setHeader(event, "Cache-Control", "no-store");
  const id = v.safeParse(positiveId, getRouterParam(event, "id"));
  const body = v.safeParse(MergeApplyInput, await readBody<unknown>(event));
  const requestId = getHeader(event, "idempotency-key");
  if (!id.success || !body.success || !requestId || !isUuid(requestId)) {
    throw createError({
      statusCode: 400,
      message: "Invalid merge input or missing UUID Idempotency-Key.",
    });
  }

  try {
    return await applyVoiceActorMerge(
      event,
      admin.id,
      requestId,
      id.output,
      body.output,
      "website",
    );
  } catch (error) {
    if (error instanceof ApiError) {
      throw createError({
        statusCode: error.status,
        message: error.message,
        data: { code: error.code },
      });
    }
    throw error;
  }
});
