import { createHash } from "node:crypto";
import { getSqliteCache } from "../utils/cache/sqlite-store";

export interface OgImage {
  png: Uint8Array;
  etag: string;
  /** Epoch milliseconds after which the image must be rendered again. */
  expiresAt: number;
}

export interface RenderedOgImage {
  png: Uint8Array;
  /** How long this image may be reused; see `cardTtlSeconds`. */
  ttlSeconds: number;
}

const MISSING_TTL_MS = 5 * 60 * 1000;
const MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;
const MISSING_LIMIT = 1000;

// Map iteration order is insertion order, so re-inserting on a hit makes the first key the least
// recently used one.
const memory = new Map<string, OgImage>();
let memoryBytes = 0;
const missing = new Map<string, number>();
const inFlight = new Map<string, Promise<OgImage | null>>();

function makeImage(png: Uint8Array, expiresAt: number): OgImage {
  return { png, etag: `"${createHash("sha1").update(png).digest("base64url")}"`, expiresAt };
}

function forget(key: string): void {
  const entry = memory.get(key);
  if (entry) memoryBytes -= entry.png.byteLength;
  memory.delete(key);
}

function remember(key: string, image: OgImage): void {
  forget(key);
  memory.set(key, image);
  memoryBytes += image.png.byteLength;
  for (const oldKey of memory.keys()) {
    if (memoryBytes <= MEMORY_LIMIT_BYTES) break;
    forget(oldKey);
  }
}

function readMemory(key: string): OgImage | null {
  const entry = memory.get(key);
  if (!entry) return null;
  forget(key);
  if (entry.expiresAt <= Date.now()) return null;
  remember(key, entry);
  return entry;
}

/**
 * Returns the image for `key`, rendering it only when no live copy exists and only once at a time:
 * the memory cache answers repeat requests, SQLite keeps images across restarts and deploys, and
 * concurrent requests for the same key (a link shared in a busy chat) share one render. Each image
 * lives for the TTL its card asked for. `render` returns null for an unknown record, which is
 * remembered briefly so probing ids stays cheap.
 */
export async function getOrRenderOgImage(
  key: string,
  render: () => Promise<RenderedOgImage | null>,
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
      const image = makeImage(stored.value, stored.expiresAt);
      remember(key, image);
      return image;
    }
    const rendered = await render();
    if (!rendered) {
      if (missing.size >= MISSING_LIMIT) missing.clear();
      missing.set(key, Date.now() + MISSING_TTL_MS);
      return null;
    }
    const image = makeImage(rendered.png, Date.now() + rendered.ttlSeconds * 1000);
    remember(key, image);
    sqlite?.blob.put(key, rendered.png, rendered.ttlSeconds);
    return image;
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, work);
  return work;
}
