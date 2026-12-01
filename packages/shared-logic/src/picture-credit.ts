/**
 * Credit for a voice actor's picture: who made it, where it comes from, and under which licence it may be
 * shown. The database constrains `voice_actors.picture_license` to the same codes.
 */
export const PICTURE_LICENSES = {
  "cc0-1.0": { label: "CC0 1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/" },
  "public-domain": { label: "Public domain", url: null },
  "cc-by-2.0": { label: "CC BY 2.0", url: "https://creativecommons.org/licenses/by/2.0/" },
  "cc-by-2.5": { label: "CC BY 2.5", url: "https://creativecommons.org/licenses/by/2.5/" },
  "cc-by-3.0": { label: "CC BY 3.0", url: "https://creativecommons.org/licenses/by/3.0/" },
  "cc-by-4.0": { label: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
  "cc-by-sa-2.0": { label: "CC BY-SA 2.0", url: "https://creativecommons.org/licenses/by-sa/2.0/" },
  "cc-by-sa-2.5": { label: "CC BY-SA 2.5", url: "https://creativecommons.org/licenses/by-sa/2.5/" },
  "cc-by-sa-3.0": { label: "CC BY-SA 3.0", url: "https://creativecommons.org/licenses/by-sa/3.0/" },
  "cc-by-sa-4.0": { label: "CC BY-SA 4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/" },
  /** Shown with the rights holder's permission; no public licence. */
  permission: { label: "Used with permission", url: null },
} as const satisfies Record<string, { label: string; url: string | null }>;

export type PictureLicense = keyof typeof PICTURE_LICENSES;
export const PICTURE_LICENSE_CODES = [
  "cc0-1.0",
  "public-domain",
  "cc-by-2.0",
  "cc-by-2.5",
  "cc-by-3.0",
  "cc-by-4.0",
  "cc-by-sa-2.0",
  "cc-by-sa-2.5",
  "cc-by-sa-3.0",
  "cc-by-sa-4.0",
  "permission",
] as const satisfies readonly PictureLicense[];

export function isPictureLicense(value: unknown): value is PictureLicense {
  return typeof value === "string" && Object.hasOwn(PICTURE_LICENSES, value);
}

export const PICTURE_AUTHOR_MAX_LENGTH = 200;
export const PICTURE_SOURCE_URL_MAX_LENGTH = 2048;

export interface PictureCredit {
  author: string;
  sourceUrl: string | null;
  license: PictureLicense;
}

/** Why a credit was refused, or the cleaned credit. */
export type PictureCreditResult =
  | { ok: true; credit: PictureCredit }
  | { ok: false; error: string };

/** Validates raw credit input (form fields or JSON). Author and licence are required; the source is optional. */
export function parsePictureCredit(input: {
  author: unknown;
  sourceUrl: unknown;
  license: unknown;
}): PictureCreditResult {
  const author = typeof input.author === "string" ? input.author.trim() : "";
  if (!author) return { ok: false, error: "Picture author is required" };
  if (author.length > PICTURE_AUTHOR_MAX_LENGTH)
    return {
      ok: false,
      error: `Picture author must be at most ${PICTURE_AUTHOR_MAX_LENGTH} characters`,
    };
  if (!isPictureLicense(input.license))
    return { ok: false, error: "Picture licence is not supported" };

  const rawSource = typeof input.sourceUrl === "string" ? input.sourceUrl.trim() : "";
  let sourceUrl: string | null = null;
  if (rawSource) {
    if (rawSource.length > PICTURE_SOURCE_URL_MAX_LENGTH || !URL.canParse(rawSource))
      return { ok: false, error: "Picture source must be a valid URL" };
    const protocol = new URL(rawSource).protocol;
    if (protocol !== "https:" && protocol !== "http:")
      return { ok: false, error: "Picture source must be an http(s) URL" };
    sourceUrl = rawSource;
  }
  return { ok: true, credit: { author, sourceUrl, license: input.license } };
}
