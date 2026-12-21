import { randomUUID } from "node:crypto";
import { useSupabaseAdmin } from "../utils/db/client";
import { supabaseCircuitOpen } from "../utils/db/resilient-fetch";
import { providerBlockedForMs } from "../utils/provider-backoff";
import { internalRequestHeaders, resolveInternalSecret } from "../utils/internal-secret";
import {
  createMediaQueueWorker,
  registerMediaQueueWorker,
  type QueueLaneResult,
} from "../utils/media-queue-worker";
import { getReadyMediaQueueNames, type MediaQueueName } from "../utils/media-queue-readiness";
import { beginDiscordDigest, flushDiscordDigest } from "../utils/notifications/discord";
import {
  holdLongRunningTask,
  releaseLongRunningTask,
  scheduledTasksDisabled,
} from "../utils/scheduled-tasks";
import { readProperty } from "@app/shared-logic";

const TASK_NAME = "media-queue-worker";
/** Longer than the heartbeat, so one missed renewal does not hand the loop to another process. */
const LEASE_MS = 45_000;
/** Lets a fresh process serve its first requests before the queue work starts. */
const START_DELAY_MS = 20_000;
/** Bounds how long a shutdown waits for the message in flight. */
const STOP_TIMEOUT_MS = 20_000;

/**
 * Runs the media queue consumer in the server process. The Node cluster starts this plugin in
 * every worker; the lease lets exactly one of them run the loop and the rest stand by.
 * `DISABLE_SCHEDULED_TASKS=true` switches it off, for any deployment that shares the Supabase
 * project with the one that owns the queues.
 */
export default defineNitroPlugin((nitroApp) => {
  if (import.meta.prerender || process.env.E2E_TEST === "true" || scheduledTasksDisabled()) return;

  const config = useRuntimeConfig();
  const headers = internalRequestHeaders(resolveInternalSecret(config.supabaseSecretKey));
  const holder = `${process.pid}-${randomUUID()}`;
  let digestScope: object | undefined;

  const worker = createMediaQueueWorker({
    holdLease: () => holdLongRunningTask(TASK_NAME, holder, LEASE_MS),
    releaseLease: () => releaseLongRunningTask(TASK_NAME, holder),
    circuitOpen: supabaseCircuitOpen,
    // A scan needs TMDB, Wikidata and Wikipedia; an extraction needs Wikipedia (and the LLM).
    blockedForMs: (queue) =>
      queue === "wiki_scan"
        ? Math.max(
            providerBlockedForMs("tmdb"),
            providerBlockedForMs("wikidata"),
            providerBlockedForMs("wikipedia"),
          )
        : providerBlockedForMs("wikipedia"),
    getReady: async (): Promise<MediaQueueName[]> => {
      const { data, error } = await useSupabaseAdmin().rpc("get_ready_media_queues");
      if (error || !Array.isArray(data)) {
        throw error ?? new Error("Queue readiness RPC returned an invalid result");
      }
      return getReadyMediaQueueNames(data);
    },
    runOne: async (queue): Promise<QueueLaneResult> => {
      const startedAt = performance.now();
      try {
        const res = await nitroApp.localFetch("/api/process-media-queue", {
          method: "POST",
          headers,
          body: { queue },
          context: {
            // Nitro copies localFetch's platform context onto the H3 event.
            _platform: { discordDigestScope: digestScope },
          },
        });
        const durationMs = Math.round(performance.now() - startedAt);
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          console.warn(
            `[MediaQueueWorker] Queue ${queue} returned status ${res.status}: ${errText}`,
          );
          return { processed: 0, ok: false };
        }
        const body: unknown = await res.json().catch(() => undefined);
        const processed = readProperty(body, "processed");
        const processedCount = typeof processed === "number" ? processed : 0;
        console.log(
          `[MediaQueueWorker] Queue ${queue} processed=${processedCount} duration_ms=${durationMs}.`,
        );
        // A 200 can still carry `ok: false` (e.g. extraction failed); park the queue then.
        return { processed: processedCount, ok: readProperty(body, "ok") !== false };
      } catch (error) {
        console.error(`[MediaQueueWorker] Error processing queue ${queue}:`, error);
        return { processed: 0, ok: false };
      }
    },
    beginDigest: () => {
      digestScope = {};
      beginDiscordDigest(digestScope);
    },
    flushDigest: async () => {
      const scope = digestScope;
      digestScope = undefined;
      if (scope) await flushDiscordDigest(scope);
    },
    now: () => performance.now(),
  });

  registerMediaQueueWorker(worker);
  const startTimer = setTimeout(() => worker.start(), START_DELAY_MS);
  startTimer.unref();

  nitroApp.hooks.hook("close", async () => {
    clearTimeout(startTimer);
    registerMediaQueueWorker(undefined);
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, STOP_TIMEOUT_MS).unref());
    await Promise.race([worker.stop(), timeout]);
  });
});
