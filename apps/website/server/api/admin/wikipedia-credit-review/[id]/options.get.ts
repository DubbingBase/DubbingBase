import { readProperty } from "@app/shared-logic";
import { defineAdminHandler } from "../../../../utils/auth-handlers";
import { useSupabaseAdmin } from "../../../../utils/db/client";

function escapePattern(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

export default defineAdminHandler(async (event) => {
  const id = Number(getRouterParam(event, "id"));
  const { q, voiceActorId: rawVoiceActorId } = getQuery(event);
  const voiceActorId = rawVoiceActorId === undefined ? null : Number(rawVoiceActorId);
  if (
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    (voiceActorId !== null && (!Number.isSafeInteger(voiceActorId) || voiceActorId <= 0))
  ) {
    throw createError({ statusCode: 400, message: "Invalid review or voice actor ID" });
  }
  const database = useSupabaseAdmin(event);
  const review = await database
    .from("wikipedia_credit_review")
    .select("content_type, content_id, language, evidence")
    .eq("id", id)
    .is("resolved_at", null)
    .maybeSingle();
  if (review.error) throw review.error;
  if (!review.data) throw createError({ statusCode: 404, message: "Credit review not found" });
  const { content_type: contentType, content_id: contentId, language, evidence } = review.data;
  const media = await database
    .from("media")
    .select("id")
    .eq("kind", contentType)
    .eq("content_id", contentId)
    .maybeSingle();
  if (media.error) throw media.error;
  if (!media.data) return { roles: [], credits: [] };
  const table =
    contentType === "movie"
      ? "movie_characters"
      : contentType === "tv"
        ? "show_characters"
        : "game_characters";

  let request = database
    .from(table)
    .select("id, name")
    .eq("media_id", media.data.id)
    .order("name")
    .order("id")
    .limit(100);
  if (typeof q === "string" && q.trim()) {
    request = request.ilike("name", `%${escapePattern(q.trim().slice(0, 100))}%`);
  }

  const [roles, project] = await Promise.all([
    request,
    database
      .from("dubbing_projects")
      .select("id")
      .eq("media_id", media.data.id)
      .eq("language", language)
      .maybeSingle(),
  ]);
  if (roles.error) throw roles.error;
  if (project.error) throw project.error;
  if (!project.data) return { roles: roles.data, credits: [] };
  let candidates = database
    .from("work")
    .select("id, actor_id, character_name, performance, voice_actors!inner(firstname, lastname)")
    .eq("dubbing_project_id", project.data.id)
    .order("id")
    .limit(100);
  if (voiceActorId !== null) {
    candidates = candidates.eq("voice_actor_id", voiceActorId);
  } else {
    const firstname = readProperty(evidence, "firstname");
    const lastname = readProperty(evidence, "lastname");
    if (typeof firstname !== "string" || typeof lastname !== "string") {
      return { roles: roles.data, credits: [] };
    }
    candidates = candidates
      .ilike("voice_actors.firstname", escapePattern(firstname.trim()))
      .ilike("voice_actors.lastname", escapePattern(lastname.trim()));
  }

  const { data: credits, error } = await candidates;
  if (error) throw error;
  return { roles: roles.data, credits };
});
