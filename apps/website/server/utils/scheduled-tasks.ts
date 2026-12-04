/**
 * Runtime switch for the Nitro scheduled tasks (dispatcher and daily trending enqueue).
 *
 * The cron schedule is compiled into every build. The VPS owns the crons: the Node server runs
 * them in process, and the Worker has no cron triggers. Any other deployment that shares the
 * same Supabase project (a staging server, a second Node instance) must set
 * `DISABLE_SCHEDULED_TASKS=true` so the tasks return without work. That also skips the
 * dispatcher kick that `/api/media-queue` fires after an add: the deployment that owns the
 * crons picks the message up on its next tick.
 */
export function scheduledTasksDisabled(env: Record<string, string | undefined> = process.env) {
  const value = (env.DISABLE_SCHEDULED_TASKS ?? env.NUXT_DISABLE_SCHEDULED_TASKS)?.trim();
  return value?.toLowerCase() === "true";
}

/** Result a task returns when it was switched off. */
export const SCHEDULED_TASKS_DISABLED_RESULT = {
  result: "skipped",
  reason: "scheduled_tasks_disabled",
} as const;
