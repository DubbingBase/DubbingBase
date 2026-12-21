import { getSqliteCache } from "./cache/sqlite-store";

/**
 * Runtime switch for the scheduled work (the media queue worker and the daily trending enqueue).
 *
 * The cron schedule is compiled into every build and the queue worker starts with every server.
 * The VPS owns them: the Node server runs both in process. Any other deployment that shares the
 * same Supabase project (a staging server, a second Node instance) must set
 * `DISABLE_SCHEDULED_TASKS=true` so the tasks return without work. The queue worker
 * then never starts, so a message added through `/api/media-queue` is picked up by the
 * deployment that owns the queues.
 */
export function scheduledTasksDisabled(env: Record<string, string | undefined> = process.env) {
  const value = (env.DISABLE_SCHEDULED_TASKS ?? env.NUXT_DISABLE_SCHEDULED_TASKS)?.trim();
  return value?.toLowerCase() === "true";
}

/**
 * Whether this process should run a scheduled task now. The Node cluster preset starts the cron
 * timers in every worker, so the first worker to claim the lease runs the tick and the others
 * skip it. Without a SQLite store (a single process) every tick runs.
 */
export function claimScheduledTask(name: string, leaseMs: number): boolean {
  return getSqliteCache()?.acquireLease(`task:${name}`, leaseMs) ?? true;
}

/**
 * Whether this process owns the long-running `name` loop now. Call it again to keep the lease
 * alive; the first call after another holder's lease expired (or was released) takes it over.
 * Without a SQLite store (a single process) the caller always owns the loop.
 */
export function holdLongRunningTask(name: string, holder: string, leaseMs: number): boolean {
  return getSqliteCache()?.claimOwnedLease(`loop:${name}`, holder, leaseMs) ?? true;
}

/** Hands the loop over to the next claimant, for a graceful shutdown. */
export function releaseLongRunningTask(name: string, holder: string): void {
  getSqliteCache()?.releaseOwnedLease(`loop:${name}`, holder);
}

/** Result a task returns when another cluster worker already claimed the tick. */
export const SCHEDULED_TASK_CLAIMED_ELSEWHERE_RESULT = {
  result: "skipped",
  reason: "claimed_by_another_worker",
} as const;

/** Result a task returns when it was switched off. */
export const SCHEDULED_TASKS_DISABLED_RESULT = {
  result: "skipped",
  reason: "scheduled_tasks_disabled",
} as const;
