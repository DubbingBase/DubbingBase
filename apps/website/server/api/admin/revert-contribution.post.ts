import * as v from "valibot";
import { defineAdminHandler } from "../../utils/auth-handlers";
import { useSupabaseAdmin } from "../../utils/db/client";

const bodySchema = v.strictObject({ auditLogId: v.pipe(v.string(), v.uuid()) });

/** Undoes a contributor's task answer (studio, localized name, external id or vote points). */
export default defineAdminHandler(async (event, admin) => {
  const parsed = v.safeParse(bodySchema, await readBody(event));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Invalid audit log id" });

  const { data, error } = await useSupabaseAdmin(event).rpc("revert_contribution_audit", {
    p_admin_id: admin.id,
    p_audit_log_id: parsed.output.auditLogId,
  });
  if (error) {
    if (error.code === "42501")
      throw createError({ statusCode: 403, message: "Admin access required" });
    console.error("Failed to revert a contribution:", error);
    throw createError({ statusCode: 500, message: "Internal server error" });
  }

  switch (data) {
    case "reverted":
      return { success: true };
    case "not_found":
      throw createError({ statusCode: 404, message: "Audit log not found" });
    case "already_reverted":
      throw createError({ statusCode: 400, message: "Already reverted" });
    case "state_changed":
      throw createError({
        statusCode: 409,
        message: "The value changed since this contribution, nothing was restored",
      });
    default:
      throw createError({
        statusCode: 422,
        message: "This audit event does not have a supported rollback operation",
      });
  }
});
