import { randomUUID } from "node:crypto";
import { isPictureLicense, readProperty, type PictureCredit } from "@app/shared-logic";
import type { H3Event } from "h3";
import type { useSupabaseAdmin } from "./db/client";

/** Who may replace an existing picture or change its credit; first pictures and credits are open. */
export const PICTURE_REPLACE_DENIED =
  "Only trusted contributors, admins and the voice actor's linked account can replace a profile picture";
export const PICTURE_CREDIT_DENIED =
  "Only trusted contributors, admins and the voice actor's linked account can change a picture credit";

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

/** Same limit as the Cloudflare binding in wrangler.toml: 10 uploads per 60 seconds per key. */
const NODE_LIMIT = 10;
const NODE_PERIOD_MS = 60_000;

/** In-process fixed-window limiter for the Node deployment, which has no Cloudflare binding. */
export function createInMemoryUploadLimiter(now: () => number = Date.now): UploadRateLimiter {
  const windows = new Map<string, { resetAt: number; count: number }>();
  return {
    limit: async ({ key }) => {
      const time = now();
      for (const [existing, window] of windows) {
        if (window.resetAt <= time) windows.delete(existing);
      }
      const window = windows.get(key) ?? { resetAt: time + NODE_PERIOD_MS, count: 0 };
      window.count += 1;
      windows.set(key, window);
      return { success: window.count <= NODE_LIMIT };
    },
  };
}

const nodeUploadLimiter = createInMemoryUploadLimiter();

/**
 * The Cloudflare limiter binding on Workers (a Worker without it refuses uploads), an in-memory
 * limiter on a production Node server, and none in development and tests.
 */
export function getUploadRateLimiter(event: H3Event): UploadRateLimiter | undefined {
  const cloudflare = readProperty(event.context, "cloudflare");
  const env = readProperty(cloudflare, "env");
  const binding = readProperty(env, RATE_LIMITER_BINDING);
  if (isUploadRateLimiter(binding)) return binding;
  if (cloudflare) throw new PictureError(503, "Upload protection is unavailable");
  return process.env.NODE_ENV === "production" ? nodeUploadLimiter : undefined;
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
 * Stores the image under a fresh path and swaps it in, with its credit, as the voice actor's picture. The swap, the live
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
    /** Stored with the picture; null stores it without a credit. */
    credit: PictureCredit | null;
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
      p_author: input.credit?.author,
      p_source_url: input.credit?.sourceUrl ?? undefined,
      p_license: input.credit?.license,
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
      throw new PictureError(403, PICTURE_REPLACE_DENIED);
    }
    if (code === "40001" || code === "PT409") {
      throw new PictureError(409, "Profile picture changed during upload. Try again.");
    }
    if (code === "P0002") throw new PictureError(404, "Voice actor not found");
    if (code === "23514") throw new PictureError(400, "Picture credit is invalid");
    console.error("Failed to update voice actor profile picture");
    throw new PictureError(500, "Unable to save profile picture");
  }
  return uploadedFile.path;
}

/** The credit of each given voice actor picture path that has one, by path. Legacy pictures have none. */
export async function loadPictureCredits(
  supabase: ReturnType<typeof useSupabaseAdmin>,
  paths: readonly (string | null | undefined)[],
): Promise<Map<string, PictureCredit>> {
  const wanted = [...new Set(paths.filter((path): path is string => Boolean(path)))];
  const credits = new Map<string, PictureCredit>();
  if (!wanted.length) return credits;
  const { data, error } = await supabase
    .from("images")
    .select("path, author, source_url, license")
    .eq("bucket", "voice_actor_profile_pictures")
    .in("path", wanted);
  if (error) throw error;
  for (const row of data) {
    if (!isPictureLicense(row.license)) continue;
    credits.set(row.path, { author: row.author, sourceUrl: row.source_url, license: row.license });
  }
  return credits;
}

/**
 * Sets or corrects the credit of the voice actor's current stored picture. `expectedPicture` is the
 * picture the caller saw; the database refuses the change if it has been replaced since.
 */
export async function setVoiceActorPictureCredit(
  supabaseAdmin: ReturnType<typeof useSupabaseAdmin>,
  input: {
    userId: string;
    voiceActorId: number;
    expectedPicture: string;
    credit: PictureCredit;
  },
): Promise<void> {
  const { error } = await supabaseAdmin.rpc("controlled_set_voice_actor_picture_credit", {
    p_actor_id: input.userId,
    p_voice_actor_id: input.voiceActorId,
    p_expected_picture: input.expectedPicture,
    p_author: input.credit.author,
    // The database treats a blank source as none.
    p_source_url: input.credit.sourceUrl ?? "",
    p_license: input.credit.license,
  });
  if (!error) return;
  switch (error.code) {
    case "42501":
      throw new PictureError(403, PICTURE_CREDIT_DENIED);
    case "40001":
      throw new PictureError(409, "The picture changed while you edited its credit. Try again.");
    case "P0002":
      throw new PictureError(404, "Voice actor not found");
    case "22023":
      throw new PictureError(400, "Only an uploaded picture can be credited");
    case "23514":
      throw new PictureError(400, "Picture credit is invalid");
    default:
      console.error("Failed to set voice actor picture credit");
      throw new PictureError(500, "Unable to save picture credit");
  }
}
