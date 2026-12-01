import * as v from "valibot";
import { PICTURE_LICENSE_CODES, parsePictureCredit } from "@app/shared-logic";
import { defineApiRoute } from "../../../../utils/api-v1/define";
import { ApiError } from "../../../../utils/api-v1/errors";
import { positiveId } from "../../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../../utils/db/client";
import {
  PictureError,
  checkPictureFile,
  enforceUploadLimit,
  getUploadRateLimiter,
  storeVoiceActorPicture,
} from "../../../../utils/voice-actor-picture";

export const route = defineApiRoute({
  summary: "Upload a voice actor's photo",
  description:
    "Sends one image as the voice actor's profile picture. Use `multipart/form-data` with the image in the `file` part " +
    "(`curl -X POST -H 'Authorization: Bearer …' -F file=@photo.jpg …/voice-actors/2404/picture`). " +
    "JPEG, PNG or WebP, up to 5 MiB, checked by content and not only by its declared type. " +
    "Credit the picture in the same request: `picture_author` and `picture_license` are required, `picture_source_url` is optional " +
    "(`-F picture_author='Jane Doe' -F picture_license=cc-by-sa-4.0 -F picture_source_url=https://commons.wikimedia.org/wiki/File:…`). " +
    "The credit replaces the previous picture's credit. " +
    "The image is stored under a new address and replaces the current picture in one audited step. " +
    "The token's account must be allowed to do so: anyone may add a first picture, replacing an existing one needs an administrator or a trusted contributor.",
  tags: ["Voice actors"],
  scope: "voice-actors:update",
  params: v.object({ id: positiveId }),
  query: v.object({}),
  upload: {
    description: "The photo: a JPEG, PNG or WebP image of at most 5 MiB.",
    fields: {
      picture_author: {
        description: "Who made the photo, as it should be credited (at most 200 characters).",
        required: true,
      },
      picture_license: {
        description: `The licence the photo may be shown under: one of ${PICTURE_LICENSE_CODES.join(", ")}.`,
        required: true,
      },
      picture_source_url: {
        description:
          "Where the photo comes from, such as its Wikimedia Commons page (http or https).",
      },
    },
  },
  notFound: "Voice actor not found.",
  conflict: "The picture changed while the upload ran; send it again.",
  response: v.object({
    voice_actor_id: v.number(),
    /** The stored picture, as `profile_picture` of the voice actor now reads. */
    profile_picture: v.string(),
    /** Where the image is served from. */
    url: v.string(),
    /** The credit stored with the picture. */
    picture_author: v.string(),
    picture_source_url: v.nullable(v.string()),
    picture_license: v.picklist(PICTURE_LICENSE_CODES),
  }),
  handler: async ({ event, auth, params, file, fields }) => {
    try {
      const limiter = getUploadRateLimiter(event);
      if (limiter)
        await enforceUploadLimit(limiter, `voice-actor-picture-upload-user:${auth.userId}`);

      const type = checkPictureFile(file?.data, file?.type);
      const credit = parsePictureCredit({
        author: fields.picture_author,
        sourceUrl: fields.picture_source_url,
        license: fields.picture_license,
      });
      if (!credit.ok) throw new ApiError(400, "invalid_request", credit.error);
      const supabase = useSupabaseAdmin(event);
      const { data: actor, error: readError } = await supabase
        .from("voice_actors")
        .select("id, profile_picture")
        .eq("id", params.id)
        .maybeSingle();
      if (readError) throw readError;
      if (!actor) throw new ApiError(404, "not_found", "Voice actor not found.");

      // Who may replace a picture is decided by the database function, from the account's live state.
      const path = await storeVoiceActorPicture(supabase, {
        userId: auth.userId,
        voiceActorId: params.id,
        data: file?.data ?? Buffer.alloc(0),
        type,
        previousPicture: actor.profile_picture,
        credit: credit.credit,
      });
      const { data: publicUrl } = supabase.storage
        .from("voice_actor_profile_pictures")
        .getPublicUrl(path);
      return {
        voice_actor_id: params.id,
        profile_picture: path,
        url: publicUrl.publicUrl,
        picture_author: credit.credit.author,
        picture_source_url: credit.credit.sourceUrl,
        picture_license: credit.credit.license,
      };
    } catch (error) {
      if (!(error instanceof PictureError)) throw error;
      const code =
        error.status === 400 || error.status === 413 || error.status === 415
          ? "invalid_request"
          : error.status === 403
            ? "forbidden"
            : error.status === 404
              ? "not_found"
              : error.status === 409
                ? "conflict"
                : error.status === 429
                  ? "rate_limited"
                  : error.status === 502
                    ? "upstream_error"
                    : "internal_error";
      throw new ApiError(error.status, code, error.message);
    }
  },
});

export default route.handler;
