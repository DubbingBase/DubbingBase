import { requireUser } from "../utils/auth";
import { notifyContributionEdit } from "../utils/notifications/contribution";
import { getRequestHeader, getRequestIP } from "h3";
import { useSupabaseAdmin } from "../utils/db/client";
import { parsePictureCredit } from "@app/shared-logic";
import { isLinkedToVoiceActor } from "../utils/voice-actor-claim";
import {
  PICTURE_REPLACE_DENIED,
  PictureError,
  checkPictureFile,
  enforceUploadLimit,
  getUploadRateLimiter,
  isActorPicturePath,
  removePictureBestEffort,
  storeVoiceActorPicture,
} from "../utils/voice-actor-picture";

const RATE_LIMIT_KEY_PREFIX = "voice-actor-picture-upload:";
const USER_RATE_LIMIT_KEY_PREFIX = "voice-actor-picture-upload-user:";

/** Reports a picture failure the way the website's routes always have. */
function asHttpError(error: PictureError) {
  return createError({ statusCode: error.status, message: error.message });
}

export default defineEventHandler(async (event) => {
  try {
    const rateLimiter = getUploadRateLimiter(event);
    if (rateLimiter) {
      const clientIp =
        getRequestHeader(event, "cf-connecting-ip") ??
        getRequestIP(event, { xForwardedFor: false });
      if (!clientIp) {
        throw createError({
          statusCode: 503,
          message: "Upload protection is unavailable",
        });
      }
      await enforceUploadLimit(rateLimiter, `${RATE_LIMIT_KEY_PREFIX}${clientIp}`);
    }

    // Open editing is for signed-in contributors only. The token claims below are an early
    // denial; the database function re-checks the live blocked/trusted/email state.
    const user = await requireUser(event);
    if (user.app_metadata?.blocked === true) {
      throw createError({ statusCode: 403, message: "Contributions are blocked for this account" });
    }
    // Also limit per account, so one account cannot use many IP addresses to flood storage.
    if (rateLimiter) {
      await enforceUploadLimit(rateLimiter, `${USER_RATE_LIMIT_KEY_PREFIX}${user.id}`);
    }

    const formData = await readMultipartFormData(event);
    if (!formData) {
      throw createError({ statusCode: 400, message: "No form data provided" });
    }

    const fileField = formData.find((field) => field.name === "file");
    const vaIdField = formData.find((field) => field.name === "voice_actor_id");
    const vaIdText = vaIdField?.data.toString();
    const vaId = vaIdText && /^[1-9]\d*$/.test(vaIdText) ? Number(vaIdText) : NaN;

    if (!Number.isSafeInteger(vaId) || vaId <= 0) {
      throw createError({ statusCode: 400, message: "Invalid voice_actor_id" });
    }

    const imageType = checkPictureFile(fileField?.data, fileField?.type);
    const textField = (name: string) =>
      formData.find((field) => field.name === name && !field.filename)?.data.toString();
    const credit = parsePictureCredit({
      author: textField("picture_author"),
      sourceUrl: textField("picture_source_url"),
      license: textField("picture_license"),
    });
    if (!credit.ok) throw createError({ statusCode: 400, message: credit.error });

    const supabaseAdmin = useSupabaseAdmin();
    const { data: voiceActor, error: voiceActorError } = await supabaseAdmin
      .from("voice_actors")
      .select("id, profile_picture")
      .eq("id", vaId)
      .maybeSingle();

    if (voiceActorError) {
      console.error("Failed to read voice actor before profile picture upload");
      throw createError({
        statusCode: 500,
        message: "Unable to verify voice actor",
      });
    }
    if (!voiceActor) {
      throw createError({ statusCode: 404, message: "Voice actor not found" });
    }

    const isAdmin = user.app_metadata?.role === "admin";
    const previousPicture = voiceActor.profile_picture;
    const isFirstUpload = previousPicture === null || previousPicture === "";
    // The voice actor whose account is linked to this profile may replace its picture too.
    // This is an early denial; the database function checks the live link again.
    const canReplace =
      isFirstUpload ||
      isAdmin ||
      user.app_metadata?.trusted === true ||
      (await isLinkedToVoiceActor(supabaseAdmin, user.id, vaId));
    if (!canReplace) {
      throw createError({
        statusCode: 403,
        message: PICTURE_REPLACE_DENIED,
      });
    }

    const path = await storeVoiceActorPicture(supabaseAdmin, {
      userId: user.id,
      voiceActorId: vaId,
      data: fileField?.data ?? Buffer.alloc(0),
      type: imageType,
      previousPicture,
      credit: credit.credit,
    });

    // Only admins delete a replaced image. Keeping it after a trusted replacement lets an
    // admin restore the previous picture from the change history.
    if (isAdmin && previousPicture && isActorPicturePath(previousPicture, vaId)) {
      await removePictureBestEffort(
        supabaseAdmin,
        previousPicture,
        "Failed to remove replaced voice actor profile picture",
      );
    }

    notifyContributionEdit(event, user, {
      entity: "voice actor",
      entityId: vaId,
      detail: "Profile photo uploaded",
      path: `/voice-actor/${vaId}`,
    });

    return {
      ok: true,
      fullPath: path,
    };
  } catch (error) {
    if (error instanceof PictureError) throw asHttpError(error);
    if (error && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error("Error in upload_profile_picture");
    throw createError({
      statusCode: 500,
      message: "Unable to upload profile picture",
    });
  }
});
