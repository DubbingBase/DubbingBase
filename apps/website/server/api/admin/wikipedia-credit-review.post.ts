import * as v from "valibot";
import { defineAdminHandler } from "../../utils/auth-handlers";
import { useSupabaseAdmin } from "../../utils/db/client";
import { invalidateKnownContentIds } from "../../utils/db/known-content-ids";

const positiveId = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const decision = v.variant("action", [
  v.strictObject({ action: v.literal("dismiss"), id: positiveId }),
  v.strictObject({ action: v.literal("remove"), id: positiveId }),
  v.pipe(
    v.strictObject({
      action: v.literal("publish"),
      id: positiveId,
      roleId: v.optional(v.pipe(v.string(), v.uuid())),
      roleName: v.optional(v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(300))),
      voiceActorId: v.optional(positiveId),
      existingWorkId: v.optional(positiveId),
      actorId: v.optional(positiveId),
    }),
    v.check((input) => (input.roleId === undefined) !== (input.roleName === undefined)),
  ),
]);

export default defineAdminHandler(async (event, admin) => {
  const body: unknown = await readBody(event);
  const parsed = v.safeParse(decision, body);
  if (!parsed.success) throw createError({ statusCode: 400, message: "Invalid review decision" });

  const input = parsed.output;
  const { data, error } = await useSupabaseAdmin(event).rpc("resolve_wikipedia_credit_review", {
    p_admin_id: admin.id,
    p_review_id: input.id,
    p_action: input.action,
    p_role_id: input.action === "publish" ? (input.roleId ?? null) : null,
    p_role_name: input.action === "publish" ? (input.roleName ?? null) : null,
    p_voice_actor_id: input.action === "publish" ? (input.voiceActorId ?? null) : null,
    p_existing_work_id: input.action === "publish" ? (input.existingWorkId ?? null) : null,
    p_actor_id: input.action === "publish" ? (input.actorId ?? null) : null,
  });
  if (error) {
    if (error.code === "42501")
      throw createError({ statusCode: 403, message: "Admin access required" });
    if (error.code === "P0002")
      throw createError({ statusCode: 404, message: "Credit review not found" });
    if (error.code === "PT409" || error.code === "23505" || error.code === "55000") {
      throw createError({ statusCode: 409, message: error.message });
    }
    if (error.code === "22023" || error.code === "23503") {
      throw createError({ statusCode: 422, message: error.message });
    }
    throw error;
  }
  if (input.action !== "dismiss") await invalidateKnownContentIds();
  return { workId: data };
});
