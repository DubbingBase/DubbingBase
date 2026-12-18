import { useSupabaseAdmin } from "../utils/db/client";
import { defineAdminHandler } from "../utils/auth-handlers";

export default defineAdminHandler(async (event) => {
  const { data, error } = await useSupabaseAdmin(event)
    .rpc("admin_dashboard_stats")
    .abortSignal(AbortSignal.timeout(8_000));
  if (error || !data) {
    console.error("Could not load admin dashboard statistics", { code: error?.code });
    throw createError({
      statusCode: 503,
      message: "Dashboard statistics are temporarily unavailable",
    });
  }
  return data;
});
