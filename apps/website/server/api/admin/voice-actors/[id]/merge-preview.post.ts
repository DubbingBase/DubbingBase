import * as v from "valibot";
import { MergePreviewInput } from "../../../../../shared/voice-actor-merge";
import { positiveId } from "../../../../utils/api-v1/voice-actors";
import { ApiError } from "../../../../utils/api-v1/errors";
import { defineAdminHandler } from "../../../../utils/auth-handlers";
import { previewVoiceActorMerge } from "../../../../utils/voice-actor-merge";

export default defineAdminHandler(async (event) => {
  setHeader(event, "Cache-Control", "no-store");
  const id = v.safeParse(positiveId, getRouterParam(event, "id"));
  const body = v.safeParse(MergePreviewInput, await readBody<unknown>(event));
  if (!id.success || !body.success)
    throw createError({ statusCode: 400, message: "Invalid merge preview input." });

  try {
    return await previewVoiceActorMerge(event, id.output, body.output.duplicateIds);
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
