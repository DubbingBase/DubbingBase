import { getSqliteCache } from "./cache/sqlite-store";

/**
 * Runtime switch for the Nitro scheduled tasks (dispatcher and daily trending enqueue).
 *
 * The cron schedule is compiled into every build. The VPS owns the crons: the Node server runs
 * them in process. Any other deployment that shares the
 * same Supabase project (a staging server, a second Node instance) must set
 * `DISABLE_SCHEDULED_TASKS=true` so the tasks return without work. That also skips the
 * dispatcher kick that `/api/media-queue` fires after an add: the deployment that owns the
 * crons picks the message up on its next tick.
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
