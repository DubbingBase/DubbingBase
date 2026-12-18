import { defineAdminHandler } from "../../utils/auth-handlers";
import { useSupabaseAdmin } from "../../utils/db/client";

/** Pairs of profiles that contributors agreed are the same person, waiting for an admin merge. */
export default defineAdminHandler(async (event) => {
  const supabaseAdmin = useSupabaseAdmin(event);
  const { data: decisions, error } = await supabaseAdmin
    .from("contribution_decisions")
    .select("entity_id, decided_at")
    .eq("category", "report_duplicate_actor")
    .eq("outcome", "same")
    .order("decided_at", { ascending: false })
    .limit(200);
  if (error) {
    console.error("Failed to list duplicate reports:", error);
    throw createError({ statusCode: 500, message: "Internal server error" });
  }

  const pairs = decisions.flatMap((decision) => {
    const [first, second] = decision.entity_id.split(":").map(Number);
    return first && second ? [{ decidedAt: decision.decided_at, first, second }] : [];
  });
  const ids = [...new Set(pairs.flatMap((pair) => [pair.first, pair.second]))];
  const { data: actors, error: actorsError } = ids.length
    ? await supabaseAdmin.from("voice_actors").select("id, firstname, lastname").in("id", ids)
    : { data: [], error: null };
  if (actorsError) {
    console.error("Failed to load duplicate report actors:", actorsError);
    throw createError({ statusCode: 500, message: "Internal server error" });
  }

  const names = new Map(
    actors.map((actor) => [actor.id, `${actor.firstname ?? ""} ${actor.lastname ?? ""}`.trim()]),
  );
  return {
    pairs: pairs
      // A pair whose profiles were already merged no longer needs attention.
      .filter((pair) => names.has(pair.first) && names.has(pair.second))
      .map((pair) => ({
        decidedAt: pair.decidedAt,
        actors: [
          { id: pair.first, name: names.get(pair.first) ?? "" },
          { id: pair.second, name: names.get(pair.second) ?? "" },
        ],
      })),
  };
});
