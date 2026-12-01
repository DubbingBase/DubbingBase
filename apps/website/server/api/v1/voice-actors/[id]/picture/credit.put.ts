import * as v from "valibot";
import { PICTURE_LICENSE_CODES, parsePictureCredit } from "@app/shared-logic";
import { defineApiRoute } from "../../../../../utils/api-v1/define";
import { ApiError } from "../../../../../utils/api-v1/errors";
import { PictureCreditSchema, positiveId } from "../../../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../../../utils/db/client";
import { PictureError, setVoiceActorPictureCredit } from "../../../../../utils/voice-actor-picture";

export const route = defineApiRoute({
  summary: "Set the credit of a voice actor's photo",
  description:
    "Sets or corrects the author, licence and source of the voice actor's current photo, without uploading it again. " +
    "Anyone may add a missing credit; changing an existing one needs an administrator or a trusted contributor. " +
    "Only a photo uploaded to DubbingBase can be credited, not an external picture URL.",
  tags: ["Voice actors"],
  scope: "voice-actors:update",
  params: v.object({ id: positiveId }),
  query: v.object({}),
  body: v.strictObject({
    /** Who made the photo, as it should be credited. */
    author: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
    /** The licence the photo may be shown under. */
    license: v.picklist(PICTURE_LICENSE_CODES),
    /** Where the photo comes from, such as its Wikimedia Commons page. */
    source_url: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(2048)))),
  }),
  notFound: "Voice actor not found.",
  conflict: "The photo was replaced while the credit was sent; read it again and retry.",
  response: v.object({
    voice_actor_id: v.number(),
    profile_picture: v.string(),
    picture_credit: v.nonNullable(PictureCreditSchema),
  }),
  handler: async ({ event, auth, params, body }) => {
    const credit = parsePictureCredit({
      author: body.author,
      sourceUrl: body.source_url,
      license: body.license,
    });
    if (!credit.ok) throw new ApiError(400, "invalid_request", credit.error);

    const supabase = useSupabaseAdmin(event);
    const { data: actor, error: readError } = await supabase
      .from("voice_actors")
      .select("profile_picture")
      .eq("id", params.id)
      .maybeSingle();
    if (readError) throw readError;
    if (!actor) throw new ApiError(404, "not_found", "Voice actor not found.");
    if (!actor.profile_picture)
      throw new ApiError(400, "invalid_request", "The voice actor has no photo to credit.");

    try {
      await setVoiceActorPictureCredit(supabase, {
        userId: auth.userId,
        voiceActorId: params.id,
        expectedPicture: actor.profile_picture,
        credit: credit.credit,
      });
    } catch (error) {
      if (!(error instanceof PictureError)) throw error;
      const code =
        error.status === 400
          ? "invalid_request"
          : error.status === 403
            ? "forbidden"
            : error.status === 404
              ? "not_found"
              : error.status === 409
                ? "conflict"
                : "internal_error";
      throw new ApiError(error.status, code, error.message);
    }
    return {
      voice_actor_id: params.id,
      profile_picture: actor.profile_picture,
      picture_credit: {
        author: credit.credit.author,
        source_url: credit.credit.sourceUrl,
        license: credit.credit.license,
      },
    };
  },
});

export default route.handler;
