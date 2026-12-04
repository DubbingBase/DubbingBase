import { createHash } from "node:crypto";
import { getSqliteCache } from "../utils/cache/sqlite-store";

export interface OgImage {
  png: Uint8Array;
  etag: string;
}

/** Rendered images change only when their record or the design does; a day is a safe ceiling. */
export const OG_IMAGE_TTL_SECONDS = 24 * 60 * 60;
const MISSING_TTL_MS = 5 * 60 * 1000;
const MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;
const MISSING_LIMIT = 1000;

interface MemoryEntry {
  image: OgImage;
  expiresAt: number;
}

// Map iteration order is insertion order, so re-inserting on a hit makes the first key the least
// recently used one.
const memory = new Map<string, MemoryEntry>();
let memoryBytes = 0;
const missing = new Map<string, number>();
const inFlight = new Map<string, Promise<OgImage | null>>();

function makeEtag(png: Uint8Array): string {
  return `"${createHash("sha1").update(png).digest("base64url")}"`;
}

function remember(key: string, image: OgImage): void {
  const previous = memory.get(key);
  if (previous) memoryBytes -= previous.image.png.byteLength;
  memory.delete(key);
  memory.set(key, { image, expiresAt: Date.now() + OG_IMAGE_TTL_SECONDS * 1000 });
  memoryBytes += image.png.byteLength;
  for (const [oldKey, entry] of memory) {
    if (memoryBytes <= MEMORY_LIMIT_BYTES) break;
    memory.delete(oldKey);
    memoryBytes -= entry.image.png.byteLength;
  }
}

function readMemory(key: string): OgImage | null {
  const entry = memory.get(key);
  if (!entry) return null;
  memory.delete(key);
  memoryBytes -= entry.image.png.byteLength;
  if (entry.expiresAt <= Date.now()) return null;
  memory.set(key, entry);
  memoryBytes += entry.image.png.byteLength;
  return entry.image;
}

/**
 * Returns the image for `key`, rendering it at most once per day and once at a time: the memory
 * cache answers repeat requests, SQLite keeps images across restarts and deploys, and concurrent
 * requests for the same key (a link shared in a busy chat) share one render. `render` returns
 * null for an unknown record, which is remembered briefly so probing ids stays cheap.
 */
export async function getOrRenderOgImage(
  key: string,
  render: () => Promise<Uint8Array | null>,
): Promise<OgImage | null> {
  const cached = readMemory(key);
  if (cached) return cached;

  const missingUntil = missing.get(key);
  if (missingUntil !== undefined) {
    if (missingUntil > Date.now()) return null;
    missing.delete(key);
  }

  const pending = inFlight.get(key);
  if (pending) return pending;

  const work = (async (): Promise<OgImage | null> => {
    const sqlite = getSqliteCache();
    const stored = sqlite?.blob.get(key);
    if (stored) {
      const image = { png: stored, etag: makeEtag(stored) };
      remember(key, image);
      return image;
    }
    const png = await render();
    if (!png) {
      if (missing.size >= MISSING_LIMIT) missing.clear();
      missing.set(key, Date.now() + MISSING_TTL_MS);
      return null;
    }
    const image = { png, etag: makeEtag(png) };
    remember(key, image);
    sqlite?.blob.put(key, png, OG_IMAGE_TTL_SECONDS);
    return image;
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, work);
  return work;
}
