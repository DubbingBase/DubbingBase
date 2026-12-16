import { cachePublicData } from "../utils/cache/public-data";
import { setPublicCacheHeaders } from "../utils/cache/http";
import { useSupabaseAdmin } from "../utils/db/client";

const loadHomeStats = cachePublicData("home-stats", async () => {
  const supabase = useSupabaseAdmin();
  const [voiceActors, projects, works] = await Promise.all([
    supabase.from("voice_actors").select("*", { count: "exact", head: true }),
    supabase.from("dubbing_projects").select("*", { count: "exact", head: true }),
    supabase.from("work").select("*", { count: "exact", head: true }),
  ]);
  const error = voiceActors.error ?? projects.error ?? works.error;
  if (error) throw error;
  return {
    voiceActorCount: voiceActors.count ?? 0,
    dubbingProjectCount: projects.count ?? 0,
    workCount: works.count ?? 0,
  };
});

export default defineEventHandler(async (event) => {
  try {
    const stats = await loadHomeStats();
    setPublicCacheHeaders(event, "discovery");
    return stats;
  } catch (error) {
    console.error("Error in home-stats:", error);
    throw createError({ statusCode: 500, message: "Internal server error" });
  }
});
