import { isRecord } from "@app/shared-logic";
import { createCacheNamespace } from "../cache";
import { useCache } from "../index";
import { useSupabaseOptionalAdmin } from "./client";
import { supabaseCircuitOpen } from "./resilient-fetch";

/**
 * When was each movie or show last scanned?
 *
 * The database enforces the navigation cooldown by reading the whole scan archive for one title, and most
 * page visits only learn that the cooldown holds. One snapshot of the recent scans, shared across processes
 * for an hour, answers those visits without a query.
 *
 * A stale or unavailable snapshot is harmless: a title missing from it goes to the database, which still
 * enforces the cooldown.
 */

const SNAPSHOT_KEY = "recent-wiki-scans-v1";
const SNAPSHOT_TTL_SECONDS = 60 * 60;
/** Lifetime of the per-process copy, so the stored JSON is not parsed on every visit. */
const MEMORY_TTL_MS = 5 * 60 * 1000;

/** "<media_type>:<tmdb_id>" to the epoch seconds of its latest archived scan. */
type Snapshot = Record<string, number>;

const namespace = createCacheNamespace<Snapshot>();
let memory: { value: Snapshot; expiresAt: number } | null = null;

function parseSnapshot(value: unknown): Snapshot {
  if (!isRecord(value)) throw new Error("Recent wiki scans snapshot is malformed");
  const snapshot: Snapshot = {};
  for (const [key, at] of Object.entries(value)) {
    if (typeof at === "number") snapshot[key] = at;
  }
  return snapshot;
}

async function fetchSnapshot(): Promise<Snapshot> {
  const { data, error } = await useSupabaseOptionalAdmin().rpc("get_recent_wiki_scans");
  if (error) throw error;
  return parseSnapshot(data);
}

async function loadSnapshot(): Promise<Snapshot> {
  if (memory && memory.expiresAt > Date.now()) return memory.value;
  // Do not add an archive-wide read to a project that is already unreachable.
  if (supabaseCircuitOpen()) return {};
  let value: Snapshot = {};
  try {
    value = parseSnapshot(
      await useCache().getOrFetch(namespace, SNAPSHOT_KEY, fetchSnapshot, {
        cachePolicy: "persistent",
        ttl: SNAPSHOT_TTL_SECONDS,
      }),
    );
  } catch (error) {
    // Kept in memory as empty, so a failing snapshot is not retried on every visit.
    console.warn("[RecentWikiScans] Snapshot unavailable; asking the database per title.", error);
  }
  memory = { value, expiresAt: Date.now() + MEMORY_TTL_MS };
  return value;
}

/** True when a scan of this title is known to have been archived less than `windowMs` ago. */
export async function wasScannedWithin(
  mediaType: "movie" | "tv",
  mediaId: number,
  windowMs: number,
): Promise<boolean> {
  const snapshot = await loadSnapshot();
  const archivedAt = snapshot[`${mediaType}:${mediaId}`];
  return archivedAt !== undefined && Date.now() - archivedAt * 1000 < windowMs;
}

/** Test hook: forget the per-process copy. */
export function resetRecentWikiScansMemory(): void {
  memory = null;
}
