import * as v from "valibot";
import { defineUserHandler } from "../utils/auth-handlers";
import { checkExternalId } from "../utils/contribution/external-id-check";
import { isTaskClaimId } from "../utils/contribution/task-submission-validation";
import { useSupabaseAdmin } from "../utils/db/client";
import { invalidateKnownContentIds } from "../utils/db/known-content-ids";

const text = (max: number) => v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(max));

// One strict shape per answer; the database re-validates it against the claimed task.
const answerSchema = v.union([
  v.strictObject({ studio_id: v.pipe(v.number(), v.safeInteger(), v.minValue(1)) }),
  v.strictObject({ studio_name: text(200) }),
  v.strictObject({ language: v.pipe(v.string(), v.regex(/^[a-z]{2}$/)), name: text(200) }),
  v.strictObject({
    field: v.picklist(["tmdb_id", "wikidata_id"]),
    value: v.pipe(v.string(), v.trim(), v.regex(/^(?:[1-9][0-9]{0,11}|Q[1-9][0-9]{0,11})$/)),
  }),
  // The role id of a Wikipedia review, "none", yes/no or same/different.
  v.strictObject({ answer: text(64) }),
]);

const bodySchema = v.strictObject({
  claimId: v.pipe(
    v.string(),
    v.check((value) => isTaskClaimId(value)),
  ),
  answer: answerSchema,
});

export default defineUserHandler(async (event, user) => {
  const parsed = v.safeParse(bodySchema, await readBody(event));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Invalid answer" });
  const { claimId, answer } = parsed.output;

  const supabaseAdmin = useSupabaseAdmin(event);
  let payload: Record<string, string | boolean | number> = { ...answer };

  if ("field" in answer) {
    // The id is checked on the server: the browser's word is never trusted for `verified`.
    const { data: claim } = await supabaseAdmin
      .from("gamification_task_locks")
      .select("entity_id, category")
      .eq("claim_id", claimId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (
      !claim ||
      claim.category !== "match_external_id" ||
      !/^[1-9][0-9]{0,18}$/.test(claim.entity_id)
    ) {
      throw createError({ statusCode: 409, message: "This task is no longer available" });
    }
    const { data: actor } = await supabaseAdmin
      .from("voice_actors")
      .select("firstname, lastname")
      .eq("id", Number(claim.entity_id))
      .maybeSingle();
    if (!actor) throw createError({ statusCode: 409, message: "This task is no longer available" });
    if (
      (answer.field === "tmdb_id" && !/^[1-9][0-9]*$/.test(answer.value)) ||
      (answer.field === "wikidata_id" && !answer.value.startsWith("Q"))
    ) {
      throw createError({ statusCode: 400, message: "Invalid answer" });
    }

    let check: Awaited<ReturnType<typeof checkExternalId>>;
    try {
      check = await checkExternalId(
        answer.field,
        answer.value,
        `${actor.firstname ?? ""} ${actor.lastname ?? ""}`,
      );
    } catch (error) {
      console.error("External id lookup failed:", error);
      throw createError({ statusCode: 503, message: "The id could not be checked, try again" });
    }
    if (!check.found) throw createError({ statusCode: 422, message: "This id does not exist" });
    payload = {
      field: answer.field,
      value: answer.value,
      verified: check.verified,
      found_name: check.foundName,
    };
  }

  const { data, error } = await supabaseAdmin.rpc("submit_contribution_task", {
    p_claim_id: claimId,
    p_user_id: user.id,
    p_answer: payload,
  });
  if (error) {
    if (error.code === "42501")
      throw createError({ statusCode: 403, message: "Contributor access required" });
    console.error("Failed to submit contribution answer:", error);
    throw createError({ statusCode: 500, message: "Internal server error" });
  }

  const result = data?.[0];
  if (!result) throw createError({ statusCode: 500, message: "Internal server error" });
  if (result.result_status === "invalid_answer")
    throw createError({ statusCode: 400, message: "Invalid answer" });
  if (result.result_status === "invalid_claim")
    throw createError({ statusCode: 409, message: "This task is no longer available" });

  if (
    result.result_category === "review_wikipedia_credit" &&
    result.result_decision === "decided" &&
    result.result_applied &&
    "answer" in answer &&
    answer.answer !== "none"
  ) {
    await invalidateKnownContentIds();
  }

  return {
    status: result.result_status,
    pointsAwarded: result.result_points,
    decision: result.result_decision,
    applied: result.result_applied,
  };
});
