import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { readProperty } from "@app/shared-logic";
import { asString } from "../narrow";
import type { CacheKv } from "./index";

/** The match/put subset of the Web Cache API used by `edge.ts`. */
export interface HttpCacheStore {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

const MAX_BLOB_ROWS = 2000;
const MAX_SEARCH_ROWS = 2000;
const MAX_SEARCH_BYTES = 128 * 1024;
const SEARCH_TTL_MS = 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const BUSY_TIMEOUT_MS = 5000;
/** Delay before the first sweep, so a backlog left by an older version drains soon after start. */
const FIRST_SWEEP_DELAY_MS = 30 * 1000;
/** Rows deleted per statement while trimming, so the synchronous driver never blocks for long. */
const TRIM_BATCH_ROWS = 200;

/** Newest-row caps for the two tables whose rows have no cheap expiry index. */
export interface SqliteCacheLimits {
  maxHttpRows: number;
  maxKvRows: number;
}

/**
 * About 6 KB per provider response, so the HTTP cache stays near 1.5 GB and fits the page cache of
 * the VPS. Without a cap it grew to 16 GB, far past the RAM, and every read went to the disk.
 */
const DEFAULT_LIMITS: SqliteCacheLimits = { maxHttpRows: 250_000, maxKvRows: 500_000 };

/**
 * Persistent cache of the production Node server (the VPS). One SQLite file holds the KV-style
 * provider cache and the HTTP-style cache that backs the provider GET cache, the IGDB POST cache
 * and the stale-while-error fallback. Expired rows are ignored on read. `blob_cache` and
 * `search_cache` also drop them in the sweep (small, or indexed on expiry); `kv_cache` and
 * `http_cache` instead keep only their newest rows, oldest written first out: `expires_at` is
 * stored after the large value there, so an expiry scan would read every row's overflow pages.
 */
export class SqliteCache {
  private sweeping = false;

  constructor(
    private readonly db: DatabaseSync,
    private readonly limits: SqliteCacheLimits = DEFAULT_LIMITS,
  ) {
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS kv_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS http_cache (key TEXT PRIMARY KEY, content_type TEXT NOT NULL, body TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS blob_cache (key TEXT PRIMARY KEY, value BLOB NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS search_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS search_cache_expiry ON search_cache (expires_at, key);
      CREATE TABLE IF NOT EXISTS task_lease (name TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS owned_lease (name TEXT PRIMARY KEY, holder TEXT NOT NULL, expires_at INTEGER NOT NULL);
    `);
  }

  /**
   * Claims `name` for `ttlMs` unless another process holds an unexpired claim. The Node cluster
   * runs every worker's cron timers, so work that must happen once per tick takes a lease first.
   * One atomic upsert decides the winner, so a worker that restarts never leaves a task orphaned
   * for longer than the lease.
   */
  acquireLease(name: string, ttlMs: number): boolean {
    const now = Date.now();
    const result = this.db
      .prepare(
        "INSERT INTO task_lease (name, expires_at) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET expires_at = excluded.expires_at WHERE task_lease.expires_at <= ?",
      )
      .run(name, now + ttlMs, now);
    return Number(result.changes) === 1;
  }

  /**
   * Claims or renews `name` for `holder`. Unlike `acquireLease`, the current holder can extend its
   * own lease, which a long-running loop needs to keep a lease alive. Another holder wins only
   * once the lease has expired or was released.
   */
  claimOwnedLease(name: string, holder: string, ttlMs: number): boolean {
    const now = Date.now();
    const result = this.db
      .prepare(
        "INSERT INTO owned_lease (name, holder, expires_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at WHERE owned_lease.holder = excluded.holder OR owned_lease.expires_at <= ?",
      )
      .run(name, holder, now + ttlMs, now);
    return Number(result.changes) === 1;
  }

  /** Lets the next claimant take over at once instead of waiting for the lease to expire. */
  releaseOwnedLease(name: string, holder: string): void {
    this.db
      .prepare("UPDATE owned_lease SET expires_at = 0 WHERE name = ? AND holder = ?")
      .run(name, holder);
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

  /**
   * Drops expired binary and search rows, then trims the KV and HTTP tables to their newest rows.
   * Trimming runs in small batches with a yield in between, since the driver is synchronous and a
   * large backlog would otherwise freeze the server. Returns the number of rows trimmed.
   */
  async sweep(): Promise<number> {
    if (this.sweeping) return 0;
    this.sweeping = true;
    try {
      const now = Date.now();
      this.db.prepare("DELETE FROM blob_cache WHERE expires_at <= ?").run(now);
      this.db.prepare("DELETE FROM search_cache WHERE expires_at <= ?").run(now);
      const trimmed =
        (await this.trimToNewest("kv_cache", this.limits.maxKvRows)) +
        (await this.trimToNewest("http_cache", this.limits.maxHttpRows));
      // Give the write-ahead log back after a big trim instead of leaving it at its high-water mark.
      if (trimmed > 0) this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      return trimmed;
    } finally {
      this.sweeping = false;
    }
  }

  /**
   * Keeps rows whose rowid is within `maxRows` of the newest one. `INSERT OR REPLACE` gives a
   * rewritten key a fresh rowid, so rowid order is write order and the window never holds more than
   * `maxRows` rows. Finding the newest rowid and deleting a rowid range both avoid reading values.
   */
  private async trimToNewest(table: "kv_cache" | "http_cache", maxRows: number): Promise<number> {
    const newest = readProperty(
      this.db.prepare(`SELECT max(rowid) AS newest FROM ${table}`).get(),
      "newest",
    );
    if (typeof newest !== "number") return 0;
    const cutoff = newest - maxRows;
    const remove = this.db.prepare(
      `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE rowid <= ? ORDER BY rowid LIMIT ?)`,
    );
    let trimmed = 0;
    for (;;) {
      const removed = Number(remove.run(cutoff, TRIM_BATCH_ROWS).changes);
      trimmed += removed;
      if (removed < TRIM_BATCH_ROWS) return trimmed;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
}

let shared: SqliteCache | null | undefined;

/**
 * The process-wide store, or null where it does not apply: development and tests. The file is `CACHE_SQLITE_PATH`, defaulting to `.data/cache.sqlite`.
 * A store that cannot be opened is logged and skipped, so the site still runs, uncached.
 */
export function getSqliteCache(): SqliteCache | null {
  if (shared !== undefined) return shared;
  shared = null;
  if (process.env.NODE_ENV !== "production") return shared;

  const path = process.env.CACHE_SQLITE_PATH || ".data/cache.sqlite";
  try {
    const sqlite = process.getBuiltinModule("node:sqlite");
    mkdirSync(dirname(path), { recursive: true });
    // Cluster workers share this file: wait for a competing write instead of failing with SQLITE_BUSY.
    shared = new SqliteCache(new sqlite.DatabaseSync(path, { timeout: BUSY_TIMEOUT_MS }));
    const sweep = (): void => {
      // Every cluster worker owns this timer; one sweep per interval is enough.
      if (!shared?.acquireLease("sqlite-sweep", SWEEP_INTERVAL_MS - 60_000)) return;
      shared.sweep().catch((error: unknown) => console.error("[Cache] Sweep failed.", error));
    };
    setInterval(sweep, SWEEP_INTERVAL_MS).unref();
    setTimeout(sweep, FIRST_SWEEP_DELAY_MS).unref();
    console.info(`[Cache] Using SQLite cache at ${path}`);
  } catch (error) {
    console.error(`[Cache] SQLite cache unavailable at ${path}; running without one.`, error);
  }
  return shared;
}
