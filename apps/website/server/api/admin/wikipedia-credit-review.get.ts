import { readProperty } from "@app/shared-logic";
import { defineAdminHandler } from "../../utils/auth-handlers";
import { useSupabaseAdmin } from "../../utils/db/client";
import { queueMediaPath } from "../../utils/notifications/queue-links";

export default defineAdminHandler(async (event) => {
  const { after } = getQuery(event);
  const cursor = after === undefined ? 0 : Number(after);
  if (!Number.isSafeInteger(cursor) || cursor < 0) {
    throw createError({ statusCode: 400, message: "Invalid review cursor" });
  }
  const { data, error } = await useSupabaseAdmin(event)
    .from("wikipedia_credit_review")
    .select(
      "id, content_type, content_id, language, wikipedia_language, revision_id, evidence, reason, work_id, provisional_role_id",
    )
    .is("resolved_at", null)
    .gt("id", cursor)
    .order("id")
    .limit(21);
  if (error) throw error;

  const items = data.slice(0, 20).map((row) => {
    const evidenceText = (key: string): string => {
      const value = readProperty(row.evidence, key);
      return typeof value === "string" ? value : "";
    };
    return {
      id: row.id,
      mediaPath: queueMediaPath(row.content_type, row.content_id),
      contentId: row.content_id,
      contentType: row.content_type,
      language: row.language,
      source: `https://${row.wikipedia_language}.wikipedia.org/w/index.php?oldid=${row.revision_id}`,
      voiceActor: [evidenceText("firstname"), evidenceText("lastname")].join(" "),
      character: evidenceText("source_character_name"),
      originalActor: evidenceText("original_actor"),
      reason: row.reason,
      provisionalRoleId: row.provisional_role_id,
      provisionalWorkId: row.provisional_role_id ? row.work_id : null,
    };
  });
  return { items, after: data.length > 20 ? items.at(-1)?.id : undefined };
});
