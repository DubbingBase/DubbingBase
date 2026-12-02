import { useSupabaseAdmin } from "../utils/db/client";
import { resolveUser } from "../utils/auth";
import type { Json } from "@app/supabase";
import { isJson, isRecord } from "@app/shared-logic";

function getAuditValue(value: Json | null): Json | null {
  if (value !== null && typeof value === "object" && !Array.isArray(value) && "value" in value) {
    return value.value ?? null;
  }
  return null;
}

export default defineEventHandler(async (event) => {
  const user = await resolveUser(event);
  if (!user) {
    throw createError({ statusCode: 401, message: "Unauthorized" });
  }

  try {
    const body: unknown = await readBody(event);
    const input = isRecord(body) ? body : {};
    const auditLogId = input.auditLogId;
    const resolvedValue = input.resolvedValue;
    const force = input.force === true;

    if (typeof auditLogId !== "string" || !auditLogId) {
      throw createError({
        statusCode: 400,
        message: "Missing auditLogId",
      });
    }

    if (resolvedValue !== undefined && !isJson(resolvedValue)) {
      throw createError({
        statusCode: 400,
        message: "Invalid resolvedValue",
      });
    }

    const supabaseAdmin = event.context.supabaseAdmin ?? useSupabaseAdmin(event);

    const { data: auditLog, error: fetchError } = await supabaseAdmin
      .from("audit_logs")
      .select("*")
      .eq("id", auditLogId)
      .single();

    if (fetchError || !auditLog) {
      throw createError({
        statusCode: 404,
        message: "Audit log not found",
      });
    }

    if (auditLog.entity_type !== "voice_actor" || auditLog.action === "merge_voice_actors") {
      throw createError({
        statusCode: 422,
        message: "This audit event does not have a supported rollback operation",
      });
    }

    if (user.app_metadata?.role !== "admin") {
      throw createError({
        statusCode: 403,
        message: "Only admins can modify a voice actor profile picture",
      });
    }

    if (auditLog.action === "create") {
      throw createError({
        statusCode: 409,
        message: "Creation audit entries cannot be reverted",
      });
    }

    if (auditLog.reverted_at) {
      throw createError({ statusCode: 400, message: "Already reverted" });
    }

    let currentDbValue = null;
    if (auditLog.entity_type === "voice_actor") {
      const { data: currentEntity } = await supabaseAdmin
        .from("voice_actors")
        .select("profile_picture")
        .eq("id", parseInt(auditLog.entity_id, 10))
        .single();
      if (currentEntity) {
        currentDbValue = currentEntity.profile_picture;
      }
    }

    const expectedNewValue = getAuditValue(auditLog.new_value);

    if (currentDbValue !== expectedNewValue && !force) {
      throw createError({
        statusCode: 409,
        message:
          "ERR_STATE_CHANGED: The current value in the database has changed since this edit. Please verify.",
      });
    }

    const finalValue =
      resolvedValue !== undefined ? resolvedValue : getAuditValue(auditLog.previous_value);

    if (auditLog.entity_type === "voice_actor") {
      await supabaseAdmin
        .from("voice_actors")
        .update({ profile_picture: finalValue })
        .eq("id", parseInt(auditLog.entity_id, 10));
    }

    await supabaseAdmin
      .from("audit_logs")
      .update({ reverted_at: new Date().toISOString() })
      .eq("id", auditLogId);

    await supabaseAdmin.from("audit_logs").insert({
      user_id: auditLog.user_id,
      entity_type: "penalty",
      entity_id: auditLogId,
      action: "reverted_contribution",
      points_awarded: -(auditLog.points_awarded || 0),
    });

    return { success: true };
  } catch (error) {
    if (error && typeof error === "object" && "statusCode" in error) throw error;
    console.error("Unexpected error:", error);
    throw createError({ statusCode: 500, message: "Internal server error" });
  }
});
