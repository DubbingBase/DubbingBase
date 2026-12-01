import { randomUUID } from "node:crypto";
import { readProperty } from "@app/shared-logic";
import type { H3Event } from "h3";
import type { useSupabaseAdmin } from "./db/client";

/** A failed picture upload, with the HTTP status each caller (website route, public API) reports. */
export class PictureError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const MAX_PICTURE_BYTES = 5 * 1024 * 1024;
const IMMUTABLE_CACHE_SECONDS = "31536000";
const RATE_LIMITER_BINDING = "PROFILE_PICTURE_UPLOAD_LIMITER";

type ImageContentType = "image/jpeg" | "image/png" | "image/webp";
export interface PictureType {
  contentType: ImageContentType;
  extension: string;
}

const imageTypes = {
  "image/jpeg": {
    extension: "jpg",
    matches: (data: Buffer) =>
      data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff,
  },
  "image/png": {
    extension: "png",
    matches: (data: Buffer) =>
      data.length >= 8 &&
      data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  "image/webp": {
    extension: "webp",
    matches: (data: Buffer) =>
      data.length >= 12 &&
      data.toString("ascii", 0, 4) === "RIFF" &&
      data.toString("ascii", 8, 12) === "WEBP",
  },
} satisfies Record<ImageContentType, { extension: string; matches: (data: Buffer) => boolean }>;

function isImageContentType(value: string | undefined): value is ImageContentType {
  return value !== undefined && Object.hasOwn(imageTypes, value);
}

/** Checks the file's size, its declared type and its magic bytes; returns the type to store it as. */
export function checkPictureFile(data: Buffer | undefined, declaredType: string | undefined) {
  if (!data?.length) throw new PictureError(400, "Image file is required");
  if (data.length > MAX_PICTURE_BYTES)
    throw new PictureError(413, "Image must be 5 MiB or smaller");
  const contentType = declaredType?.toLowerCase();
  if (!isImageContentType(contentType) || !imageTypes[contentType].matches(data)) {
    throw new PictureError(415, "Only valid JPEG, PNG, and WebP images are supported");
  }
  return { contentType, extension: imageTypes[contentType].extension } satisfies PictureType;
}

export function isActorPicturePath(path: string, voiceActorId: number): boolean {
  const legacyPath = new RegExp(`^${voiceActorId}\\.(?:jpe?g|png|webp)$`, "i");
  const timestampPath = new RegExp(`^${voiceActorId}-\\d{10,13}\\.(?:jpe?g|png|webp)$`, "i");
  const versionedPath = new RegExp(
    `^${voiceActorId}/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\\.(?:jpe?g|png|webp)$`,
    "i",
  );
  return legacyPath.test(path) || timestampPath.test(path) || versionedPath.test(path);
}

export async function removePictureBestEffort(
  supabaseAdmin: ReturnType<typeof useSupabaseAdmin>,
  path: string,
  logMessage: string,
): Promise<void> {
  try {
    const { error } = await supabaseAdmin.storage
      .from("voice_actor_profile_pictures")
      .remove([path]);
    if (error) console.error(logMessage);
  } catch {
    console.error(logMessage);
  }
}

type UploadRateLimiter = {
  limit: (options: { key: string }) => Promise<{ success: boolean }>;
};

function isUploadRateLimiter(value: unknown): value is UploadRateLimiter {
  return typeof readProperty(value, "limit") === "function";
}

/** The Cloudflare limiter binding, or undefined outside Workers; a Worker without it refuses uploads. */
export function getUploadRateLimiter(event: H3Event): UploadRateLimiter | undefined {
  const cloudflare = readProperty(event.context, "cloudflare");
  const env = readProperty(cloudflare, "env");
  const binding = readProperty(env, RATE_LIMITER_BINDING);
  if (isUploadRateLimiter(binding)) return binding;
  if (cloudflare) throw new PictureError(503, "Upload protection is unavailable");
  return undefined;
}

export async function enforceUploadLimit(limiter: UploadRateLimiter, key: string): Promise<void> {
  let allowed: boolean;
  try {
    ({ success: allowed } = await limiter.limit({ key }));
  } catch {
    throw new PictureError(503, "Upload protection is unavailable");
  }
  if (!allowed) throw new PictureError(429, "Too many picture uploads. Try again later.");
}

/**
 * Stores the image under a fresh path and swaps it in as the voice actor's picture. The swap, the live
 * permission checks and the audit row commit together in the database; a failed swap removes the staged file.
 * Returns the stored path.
 */
export async function storeVoiceActorPicture(
  supabaseAdmin: ReturnType<typeof useSupabaseAdmin>,
  input: {
    userId: string;
    voiceActorId: number;
    data: Buffer;
    type: PictureType;
    previousPicture: string | null;
  },
): Promise<string> {
  const filePath = `${input.voiceActorId}/${randomUUID()}.${input.type.extension}`;
  const { data: uploadedFile, error: uploadError } = await supabaseAdmin.storage
    .from("voice_actor_profile_pictures")
    .upload(filePath, input.data, {
      contentType: input.type.contentType,
      upsert: false,
      // The path holds a fresh UUID, so the file never changes under the same URL.
      cacheControl: IMMUTABLE_CACHE_SECONDS,
    });
  if (uploadError || !uploadedFile) {
    console.error("Failed to upload voice actor profile picture");
    throw new PictureError(502, "Image upload failed");
  }

  const { data: swapped, error: swapError } = await supabaseAdmin.rpc(
    "controlled_set_voice_actor_picture",
    {
      p_actor_id: input.userId,
      p_voice_actor_id: input.voiceActorId,
      p_new_path: uploadedFile.path,
      p_expected_previous: input.previousPicture ?? undefined,
    },
  );
  if (swapError || !swapped?.[0]) {
    await removePictureBestEffort(
      supabaseAdmin,
      uploadedFile.path,
      "Failed to clean up staged voice actor profile picture",
    );
    const code = swapError?.code;
    if (code === "42501") {
      throw new PictureError(
        403,
        "Only trusted contributors and admins can replace a profile picture",
      );
    }
    if (code === "40001" || code === "PT409") {
      throw new PictureError(409, "Profile picture changed during upload. Try again.");
    }
    if (code === "P0002") throw new PictureError(404, "Voice actor not found");
    console.error("Failed to update voice actor profile picture");
    throw new PictureError(500, "Unable to save profile picture");
  }
  return uploadedFile.path;
}
