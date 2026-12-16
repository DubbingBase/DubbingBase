import { internalRequestHeaders, resolveInternalSecret } from "../utils/internal-secret";
import {
  SCHEDULED_TASK_CLAIMED_ELSEWHERE_RESULT,
  SCHEDULED_TASKS_DISABLED_RESULT,
  claimScheduledTask,
  scheduledTasksDisabled,
} from "../utils/scheduled-tasks";

export default defineTask({
  meta: {
    name: "enqueue-trending-media",
    description: "Enqueues the daily trending movies and TV shows",
  },
  async run(event) {
    if (scheduledTasksDisabled()) return SCHEDULED_TASKS_DISABLED_RESULT;
    if (!claimScheduledTask("enqueue-trending-media", 10 * 60_000)) {
      return SCHEDULED_TASK_CLAIMED_ELSEWHERE_RESULT;
    }

    const config = useRuntimeConfig();
    const nitroApp = useNitroApp();
    const secretKey = resolveInternalSecret(config.supabaseSecretKey);

    const response = await nitroApp.localFetch("/api/prepare-trending-media", {
      method: "POST",
      headers: internalRequestHeaders(secretKey),
      context: event?.context,
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => "");
      throw new Error(`Trending media enqueue returned status ${response.status}: ${errorBody}`);
    }

    const result: unknown = await response.json();
    console.log("[Trending Media] Daily enqueue completed:", result);
    return result;
  },
});
