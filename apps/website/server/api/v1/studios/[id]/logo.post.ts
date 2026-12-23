import * as v from "valibot";
import { PICTURE_LICENSE_CODES, parsePictureCredit } from "@app/shared-logic";
import { defineApiRoute } from "../../../../utils/api-v1/define";
import { ApiError } from "../../../../utils/api-v1/errors";
import { positiveId } from "../../../../utils/api-v1/voice-actors";
import { useSupabaseAdmin } from "../../../../utils/db/client";
import { storeStudioLogo } from "../../../../utils/studio-logo";
import {
  PictureError,
  checkPictureFile,
  enforceUploadLimit,
  getUploadRateLimiter,
} from "../../../../utils/voice-actor-picture";

export const route = defineApiRoute({
  summary: "Upload a studio's logo",
  description:
    "Sends one image as the studio's logo. Use `multipart/form-data` with the image in the `file` part " +
    "(`curl -X POST -H 'Authorization: Bearer …' -F file=@logo.png -F logo_author='Dubbing Brothers' -F logo_license=permission …/studios/3/logo`). " +
    "JPEG, PNG or WebP, up to 5 MiB, checked by content and not only by its declared type. " +
    "Credit the logo in the same request: `logo_author` and `logo_license` are required, `logo_source_url` is optional. " +
    "The image is stored under a new address and replaces the current logo in one audited step; `logo_url` then holds that stored path. " +
    "The token's account must be allowed to do so: anyone may add a first logo, replacing an existing one needs an administrator, an editor or a trusted contributor.",
  tags: ["Projects"],
  scope: "studios:update",
  params: v.object({ id: positiveId }),
  query: v.object({}),
  upload: {
    description: "The logo: a JPEG, PNG or WebP image of at most 5 MiB.",
    fields: {
      logo_author: {
        description: "Who made the logo, as it should be credited (at most 200 characters).",
        required: true,
      },
      logo_license: {
        description: `The licence the logo may be shown under: one of ${PICTURE_LICENSE_CODES.join(", ")}.`,
        required: true,
      },
      logo_source_url: {
        description: "Where the logo comes from, such as its web page (http or https).",
      },
    },
  },
  notFound: "Studio not found.",
  conflict: "The logo changed while the upload ran; send it again.",
  response: v.object({
    studio_id: v.number(),
    /** The stored logo, as `logo_url` of the studio now reads. */
    logo_url: v.string(),
    /** Where the image is served from. */
    url: v.string(),
    logo_author: v.string(),
    logo_source_url: v.nullable(v.string()),
    logo_license: v.picklist(PICTURE_LICENSE_CODES),
  }),
  handler: async ({ event, auth, params, file, fields }) => {
    try {
      const limiter = getUploadRateLimiter();
      if (limiter) await enforceUploadLimit(limiter, `studio-logo-upload-user:${auth.userId}`);

      const type = checkPictureFile(file?.data, file?.type);
      const credit = parsePictureCredit({
        author: fields.logo_author,
        sourceUrl: fields.logo_source_url,
        license: fields.logo_license,
      });
      if (!credit.ok) throw new ApiError(400, "invalid_request", credit.error);
      const supabase = useSupabaseAdmin(event);
      const { data: studio, error: readError } = await supabase
        .from("companies")
        .select("id, logo_url")
        .eq("id", params.id)
        .contains("roles", ["studio"])
        .maybeSingle();
      if (readError) throw readError;
      if (!studio) throw new ApiError(404, "not_found", "Studio not found.");

      // Who may replace a logo is decided by the database function, from the account's live state.
      const path = await storeStudioLogo(supabase, {
        userId: auth.userId,
        studioId: params.id,
        data: file?.data ?? Buffer.alloc(0),
        type,
        previousLogo: studio.logo_url,
        credit: credit.credit,
      });
      const { data: publicUrl } = supabase.storage.from("studio_logos").getPublicUrl(path);
      return {
        studio_id: params.id,
        logo_url: path,
        url: publicUrl.publicUrl,
        logo_author: credit.credit.author,
        logo_source_url: credit.credit.sourceUrl,
        logo_license: credit.credit.license,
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
