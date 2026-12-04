import { readProperty } from "@app/shared-logic";

const IMAGE_TIMEOUT_MS = 4000;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
// satori embeds these formats; SVG would need its own sanitising and is never a poster.
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

const PROVIDER_HOSTS = new Set([
  "image.tmdb.org",
  "images.igdb.com",
  "artworks.thetvdb.com",
  "upload.wikimedia.org",
  "commons.wikimedia.org",
]);

function isAllowedHost(url: URL, extraHosts: readonly string[]): boolean {
  if (url.protocol === "https:") {
    return PROVIDER_HOSTS.has(url.hostname) || extraHosts.includes(url.hostname);
  }
  // Local Supabase serves storage over plain HTTP.
  return (
    url.protocol === "http:" &&
    process.env.NODE_ENV !== "production" &&
    extraHosts.includes(url.hostname)
  );
}

/** The hosts a stored image URL may point at besides the media providers: our own storage. */
export function storageHosts(supabaseUrl: string | undefined): string[] {
  if (!supabaseUrl) return [];
  try {
    return [new URL(supabaseUrl).hostname];
  } catch {
    return [];
  }
}

export interface ImageLoader {
  /** The image as a data URI, or null when there is none or it could not be fetched. */
  load(imageUrl: string | null | undefined): Promise<string | null>;
  /** Records a failure that is not an image download (a provider lookup for a poster). */
  markFailed(): void;
  /** True once anything failed in a way a retry could fix; the card is then short-lived. */
  readonly failed: boolean;
}

/**
 * Downloads images for embedding, remembering whether any download failed so the card can be
 * marked incomplete. Only provider CDNs and our own storage are contacted, so an address saved in
 * the database can never make the server request an internal host; redirects are not followed for
 * the same reason. An address that is not allowed, or not an image, is a permanent "no image", not
 * a failure.
 */
export function createImageLoader(extraHosts: readonly string[] = []): ImageLoader {
  let failed = false;
  return {
    get failed() {
      return failed;
    },
    markFailed() {
      failed = true;
    },
    async load(imageUrl) {
      if (!imageUrl) return null;
      let url: URL;
      try {
        url = new URL(imageUrl);
      } catch {
        return null;
      }
      if (!isAllowedHost(url, extraHosts)) return null;
      try {
        const response = await fetch(url, {
          redirect: "manual",
          signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
        });
        if (!response.ok) {
          // A missing image will stay missing; a server error or throttling may pass.
          if (response.status >= 429) failed = true;
          return null;
        }
        const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
        if (!IMAGE_TYPES.has(contentType)) return null;
        if (Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) return null;
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) return null;
        return `data:${contentType};base64,${bytes.toString("base64")}`;
      } catch (error) {
        failed = true;
        if (readProperty(error, "name") !== "TimeoutError") {
          console.warn("[OG] Image download failed:", url.hostname);
        }
        return null;
      }
    },
  };
}
