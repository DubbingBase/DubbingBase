import * as v from "valibot";
import { defineAdminHandler } from "../../../utils/auth-handlers";
import { useSupabaseAdmin } from "../../../utils/db/client";
import { scheduleBackgroundTask } from "../../../utils/background";

// Only the two queues the dispatcher drains: the others are history.
const bodySchema = v.strictObject({
  id: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  queueName: v.picklist(["wiki_scan", "wiki_extract"]),
});

/** Moves a waiting request ahead of the ordinary ones, the way a manual request is handled. */
export default defineAdminHandler(async (event) => {
  const parsed = v.safeParse(bodySchema, await readBody(event));
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: "Invalid queue item" });
  }

  const { data, error } = await useSupabaseAdmin(event).rpc("prioritize_media_queue_item", {
    p_id: parsed.output.id,
    p_queue_name: parsed.output.queueName,
  });
  if (error) {
    throw createError({ statusCode: 500, message: "Failed to prioritize the media queue item" });
  }
  if (!data) {
    throw createError({
      statusCode: 409,
      message: "This request is no longer waiting, or is already a priority",
    });
  }

  // Start draining now instead of waiting for the next minute tick, like a manual request does.
  scheduleBackgroundTask(
    event,
    async () => {
      await runTask("dispatcher", { context: event.context });
    },
    "prioritize-queue-kick",
  );

  return { success: true };
});
