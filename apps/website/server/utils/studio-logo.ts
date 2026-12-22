import { randomUUID } from "node:crypto";
import type { PictureCredit } from "@app/shared-logic";
import type { useSupabaseAdmin } from "./db/client";
import { PictureError, removePictureBestEffort, type PictureType } from "./voice-actor-picture";

export const LOGO_REPLACE_DENIED =
  "Only trusted contributors, editors and admins can replace a studio logo";

const IMMUTABLE_CACHE_SECONDS = "31536000";

/**
 * Stores the image under a fresh path in the `studio_logos` bucket and swaps it in, with its credit, as
 * the studio's logo. The swap, the live permission checks and the audit row commit together in the
 * database; a failed swap removes the staged file. Returns the stored path, which is the new `logo_url`.
 */
export async function storeStudioLogo(
  supabaseAdmin: ReturnType<typeof useSupabaseAdmin>,
  input: {
    userId: string;
    studioId: number;
    data: Buffer;
    type: PictureType;
    previousLogo: string | null;
    credit: PictureCredit;
  },
): Promise<string> {
  const filePath = `${input.studioId}/${randomUUID()}.${input.type.extension}`;
  const { data: uploadedFile, error: uploadError } = await supabaseAdmin.storage
    .from("studio_logos")
    .upload(filePath, input.data, {
      contentType: input.type.contentType,
      upsert: false,
      // The path holds a fresh UUID, so the file never changes under the same URL.
      cacheControl: IMMUTABLE_CACHE_SECONDS,
    });
  if (uploadError || !uploadedFile) {
    console.error("Failed to upload studio logo");
    throw new PictureError(502, "Image upload failed");
  }

  const { data: swapped, error: swapError } = await supabaseAdmin.rpc(
    "controlled_set_studio_logo",
    {
      p_actor_id: input.userId,
      p_studio_id: input.studioId,
      p_new_path: uploadedFile.path,
      p_expected_previous: input.previousLogo ?? undefined,
      p_author: input.credit.author,
      p_source_url: input.credit.sourceUrl ?? undefined,
      p_license: input.credit.license,
    },
  );
  if (swapError || !swapped?.[0]) {
    await removePictureBestEffort(
      supabaseAdmin,
      uploadedFile.path,
      "Failed to clean up staged studio logo",
      "studio_logos",
    );
    const code = swapError?.code;
    if (code === "42501") throw new PictureError(403, LOGO_REPLACE_DENIED);
    if (code === "40001" || code === "PT409")
      throw new PictureError(409, "Studio logo changed during upload. Try again.");
    if (code === "P0002") throw new PictureError(404, "Studio not found");
    if (code === "23514" || code === "22023") throw new PictureError(400, "Logo credit is invalid");
    console.error("Failed to update studio logo");
    throw new PictureError(500, "Unable to save studio logo");
  }
  return uploadedFile.path;
}
