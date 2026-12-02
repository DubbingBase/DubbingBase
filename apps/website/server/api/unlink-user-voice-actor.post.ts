import { defineUserHandler } from "../utils/auth-handlers";
import { isRecord } from "@app/shared-logic";

function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

function parseVoiceActorId(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function unlinkError(statusCode: number, message: string) {
  return createError({ statusCode, statusMessage: message, message });
}

function mapRpcError(code: string): never {
  if (code === "42501" || code === "28000") {
    throw unlinkError(403, "Only administrators can unlink a user from a voice actor");
  }
  if (code === "P2001" || code === "23505" || code === "55000") {
    throw unlinkError(409, "The link changed or the request id was reused; reload and retry");
  }
  if (["22023", "22P02", "22003"].includes(code)) {
    throw unlinkError(400, "User voice-actor unlink fields are invalid");
  }
  console.error("Controlled user voice-actor unlink failed", { code });
  throw unlinkError(500, "Failed to unlink user from voice actor; no changes were saved");
}

/**
 * Removes the link between a user account and a voice actor profile, which ends the account's
 * ownership of the profile at once. Admin only; the database function repeats that check and
 * audits the removal. `link_id` is the link the admin saw, so a link changed in the meantime
 * is reported instead of silently removed.
 */
export default defineUserHandler(async (event, user) => {
  if (user.app_metadata?.role !== "admin") {
    throw unlinkError(403, "Unauthorized: Admin access required");
  }

  const body: unknown = await readBody(event);
  if (!isRecord(body)) throw unlinkError(400, "Invalid user voice-actor unlink request");
  const allowedKeys = ["request_id", "user_id", "voice_actor_id", "link_id"];
  if (Object.keys(body).some((key) => !allowedKeys.includes(key))) {
    throw unlinkError(400, "User voice-actor unlink contains an unknown field");
  }

  const voiceActorId = parseVoiceActorId(body.voice_actor_id);
  if (
    !isUuid(body.request_id) ||
    !isUuid(body.user_id) ||
    !isUuid(body.link_id) ||
    voiceActorId === null
  ) {
    throw unlinkError(
      400,
      "A valid request_id, user_id, link_id, and positive voice_actor_id are required",
    );
  }

  const supabase = event.context.supabase;
  if (!supabase) throw unlinkError(500, "Authentication client is unavailable");

  const { data, error } = await supabase.rpc("delete_user_voice_actor_link_controlled", {
    p_actor_id: user.id,
    p_request_id: body.request_id,
    p_user_id: body.user_id,
    p_voice_actor_id: voiceActorId,
    p_expected_link_id: body.link_id,
  });
  if (error) mapRpcError(error.code);

  const result = data?.[0];
  if (!result) {
    throw unlinkError(500, "Failed to unlink user from voice actor; no changes were saved");
  }

  return {
    success: true,
    deleted: result.deleted,
    replayed: result.replayed,
    auditLogId: result.audit_log_id,
  };
});
