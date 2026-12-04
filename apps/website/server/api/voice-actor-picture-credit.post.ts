import { isRecord, parsePictureCredit } from "@app/shared-logic";
import { defineUserHandler } from "../utils/auth-handlers";
import { useSupabaseAdmin } from "../utils/db/client";
import { notifyContributionEdit } from "../utils/notifications/contribution";
import { PictureError, setVoiceActorPictureCredit } from "../utils/voice-actor-picture";

/**
 * Sets or corrects the credit of a voice actor's current picture without uploading it again.
 * Body: `{ voice_actor_id, expected_picture, picture_author, picture_license, picture_source_url? }`.
 * Anyone may add a missing credit; changing an existing one needs a trusted account or an admin
 * (the database function checks the live account state).
 */
export default defineUserHandler(async (event, user) => {
  if (user.app_metadata?.blocked === true) {
    throw createError({ statusCode: 403, message: "Contributions are blocked for this account" });
  }
  const body: unknown = await readBody(event);
  if (!isRecord(body)) throw createError({ statusCode: 400, message: "A JSON body is required" });

  const voiceActorId = body.voice_actor_id;
  if (
    typeof voiceActorId !== "number" ||
    !Number.isSafeInteger(voiceActorId) ||
    voiceActorId <= 0
  ) {
    throw createError({ statusCode: 400, message: "Invalid voice_actor_id" });
  }
  const expectedPicture = body.expected_picture;
  if (typeof expectedPicture !== "string" || !expectedPicture) {
    throw createError({ statusCode: 400, message: "expected_picture is required" });
  }
  const credit = parsePictureCredit({
    author: body.picture_author,
    sourceUrl: body.picture_source_url,
    license: body.picture_license,
  });
  if (!credit.ok) throw createError({ statusCode: 400, message: credit.error });

  try {
    await setVoiceActorPictureCredit(useSupabaseAdmin(event), {
      userId: user.id,
      voiceActorId,
      expectedPicture,
      credit: credit.credit,
    });
  } catch (error) {
    if (error instanceof PictureError)
      throw createError({ statusCode: error.status, message: error.message });
    throw error;
  }

  notifyContributionEdit(event, user, {
    entity: "voice actor",
    entityId: voiceActorId,
    detail: "Photo attribution updated",
    path: `/voice-actor/${voiceActorId}`,
  });
  return { ok: true, credit: credit.credit };
});
