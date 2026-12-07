import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { readProperty } from "@app/shared-logic";
import { asString } from "../narrow";
import type { CacheKv } from "./index";

/** Same shape as the Workers Cache API subset used by `edge.ts`. */
export interface HttpCacheStore {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

const MAX_BLOB_ROWS = 2000;
const MAX_SEARCH_ROWS = 2000;
const MAX_SEARCH_BYTES = 128 * 1024;
const SEARCH_TTL_MS = 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Persistent cache for the Node deployment (the VPS), where Cloudflare KV and the Workers Cache
 * API do not exist. One SQLite file holds the KV-style provider cache and the HTTP-style cache that
 * backs the IGDB POST cache and the stale-while-error fallback. Expired rows are ignored on read
 * and deleted by an hourly sweep.
 */
export class SqliteCache {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS kv_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS http_cache (key TEXT PRIMARY KEY, content_type TEXT NOT NULL, body TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS blob_cache (key TEXT PRIMARY KEY, value BLOB NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS search_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS search_cache_expiry ON search_cache (expires_at, key);
    `);
  }

  readonly kv: CacheKv = {
    get: async <T>(key: string): Promise<T | null> => {
      const row = this.db
        .prepare("SELECT value FROM kv_cache WHERE key = ? AND expires_at > ?")
        .get(key, Date.now());
      const value = asString(readProperty(row, "value"));
      // The value was written by `put` below from JSON.stringify, so it is the caller's own T.
      // oxlint-disable-next-line typescript/no-unsafe-return
      return value === undefined ? null : JSON.parse(value);
    },
    put: async (key, value, options) => {
      this.db
        .prepare("INSERT OR REPLACE INTO kv_cache (key, value, expires_at) VALUES (?, ?, ?)")
        .run(key, value, Date.now() + options.expirationTtl * 1000);
    },
    delete: async (key) => {
      this.db.prepare("DELETE FROM kv_cache WHERE key = ?").run(key);
    },
  };

  readonly http: HttpCacheStore = {
    match: async (request) => {
      const row = this.db
        .prepare("SELECT content_type, body FROM http_cache WHERE key = ? AND expires_at > ?")
        .get(request.url, Date.now());
      const body = asString(readProperty(row, "body"));
      if (body === undefined) return undefined;
      return new Response(body, {
        headers: { "Content-Type": asString(readProperty(row, "content_type")) ?? "text/plain" },
      });
    },
    put: async (request, response) => {
      const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get("Cache-Control") ?? "")?.[1]);
      if (!maxAge) return;
      const body = await response.text();
      this.db
        .prepare(
          "INSERT OR REPLACE INTO http_cache (key, content_type, body, expires_at) VALUES (?, ?, ?, ?)",
        )
        .run(
          request.url,
          response.headers.get("Content-Type") ?? "text/plain",
          body,
          Date.now() + maxAge * 1000,
        );
    },
  };

  /** Binary values such as rendered images, which the text columns above cannot hold. */
  readonly blob = {
    get: (key: string): { value: Uint8Array; expiresAt: number } | null => {
      const row = this.db
        .prepare("SELECT value, expires_at FROM blob_cache WHERE key = ? AND expires_at > ?")
        .get(key, Date.now());
      const value = readProperty(row, "value");
      const expiresAt = readProperty(row, "expires_at");
      return value instanceof Uint8Array && typeof expiresAt === "number"
        ? { value, expiresAt }
        : null;
    },
    put: (key: string, value: Uint8Array, ttlSeconds: number): void => {
      this.db
        .prepare("INSERT OR REPLACE INTO blob_cache (key, value, expires_at) VALUES (?, ?, ?)")
        .run(key, value, Date.now() + ttlSeconds * 1000);
      // A crawler walking ids must not fill the disk before the hourly sweep: keep the newest rows.
      this.db
        .prepare(
          "DELETE FROM blob_cache WHERE key IN (SELECT key FROM blob_cache ORDER BY expires_at DESC LIMIT -1 OFFSET ?)",
        )
        .run(MAX_BLOB_ROWS);
    },
  };

  readonly search = {
    get: (key: string): { value: string; expiresAt: number } | null => {
      const row = this.db
        .prepare("SELECT value, expires_at FROM search_cache WHERE key = ? AND expires_at > ?")
        .get(key, Date.now());
      const value = asString(readProperty(row, "value"));
      const expiresAt = readProperty(row, "expires_at");
      return value !== undefined && typeof expiresAt === "number" ? { value, expiresAt } : null;
    },
    put: (key: string, value: string): void => {
      if (Buffer.byteLength(value, "utf8") > MAX_SEARCH_BYTES) return;
      this.db
        .prepare("INSERT OR REPLACE INTO search_cache (key, value, expires_at) VALUES (?, ?, ?)")
        .run(key, value, Date.now() + SEARCH_TTL_MS);
      this.db
        .prepare(
          "DELETE FROM search_cache WHERE key IN (SELECT key FROM search_cache ORDER BY expires_at DESC, key DESC LIMIT -1 OFFSET ?)",
        )
        .run(MAX_SEARCH_ROWS);
    },
  };

  sweep(): void {
    const now = Date.now();
    this.db.prepare("DELETE FROM kv_cache WHERE expires_at <= ?").run(now);
    this.db.prepare("DELETE FROM http_cache WHERE expires_at <= ?").run(now);
    this.db.prepare("DELETE FROM blob_cache WHERE expires_at <= ?").run(now);
    this.db.prepare("DELETE FROM search_cache WHERE expires_at <= ?").run(now);
  }
}

let shared: SqliteCache | null | undefined;

/**
 * The process-wide store, or null where it does not apply: Workers (which have KV and the Cache API),
 * development and tests. The file is `CACHE_SQLITE_PATH`, defaulting to `.data/cache.sqlite`.
 * A store that cannot be opened is logged and skipped, so the site still runs, uncached.
 */
export function getSqliteCache(): SqliteCache | null {
  if (shared !== undefined) return shared;
  shared = null;
  if (process.env.NODE_ENV !== "production" || Reflect.get(globalThis, "caches")) return shared;

  const path = process.env.CACHE_SQLITE_PATH || ".data/cache.sqlite";
  try {
    const sqlite = process.getBuiltinModule("node:sqlite");
    mkdirSync(dirname(path), { recursive: true });
    shared = new SqliteCache(new sqlite.DatabaseSync(path));
    setInterval(() => shared?.sweep(), SWEEP_INTERVAL_MS).unref();
    console.info(`[Cache] Using SQLite cache at ${path}`);
  } catch (error) {
    console.error(`[Cache] SQLite cache unavailable at ${path}; running without one.`, error);
  }
  return shared;
}
