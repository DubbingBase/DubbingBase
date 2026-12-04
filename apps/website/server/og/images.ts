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

/**
 * Downloads an image for embedding. Only provider CDNs and our own storage are contacted, so an
 * address saved in the database can never make the server request an internal host; redirects are
 * not followed for the same reason. Any failure yields null and the card draws a placeholder.
 */
export async function fetchImageDataUri(
  imageUrl: string | null | undefined,
  extraHosts: readonly string[] = [],
): Promise<string | null> {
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
    if (!response.ok) return null;
    const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (!IMAGE_TYPES.has(contentType)) return null;
    const declared = Number(response.headers.get("content-length"));
    if (declared > MAX_IMAGE_BYTES) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) return null;
    return `data:${contentType};base64,${bytes.toString("base64")}`;
  } catch (error) {
    if (readProperty(error, "name") !== "TimeoutError") {
      console.warn("[OG] Image download failed:", url.hostname);
    }
    return null;
  }
}
