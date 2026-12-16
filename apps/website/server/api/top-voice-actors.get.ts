import { cachePublicData } from "../utils/cache/public-data";
import { setPublicCacheHeaders } from "../utils/cache/http";
import { isVoiceActorRecord } from "../utils/voice-actor-record";
import { useSupabaseAdmin } from "../utils/db/client";

async function queryTopVoiceActors(limit: number, homeProjection: boolean) {
  const supabase = useSupabaseAdmin();
  const { data, error } = await supabase.rpc("get_top_voice_actors", {
    limit_param: limit,
  });

  if (error) throw error;

  return (data || []).map((result) => {
    if (!isVoiceActorRecord(result.voice_actor)) {
      throw new Error("Invalid voice actor data");
    }

    const profilePicture = result.voice_actor.profile_picture;

    if (homeProjection) {
      return {
        id: result.voice_actor.id,
        firstname: result.voice_actor.firstname,
        lastname: result.voice_actor.lastname,
        profile_picture: profilePicture,
      };
    }

    return {
      ...result.voice_actor,
      role_count: result.role_count,
      profile_picture: profilePicture,
    };
  });
}

const loadHomeVoiceActors = cachePublicData("top-voice-actors-home", () =>
  queryTopVoiceActors(10, true),
);

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const limit = Number(query.limit) || 10;
  const homeProjection = query.projection === "home";

  if (typeof limit !== "number" || limit < 1 || limit > 100) {
    throw createError({
      statusCode: 400,
      message: "Limit must be a number between 1 and 100",
    });
  }

  try {
    const results =
      homeProjection && limit === 10
        ? await loadHomeVoiceActors()
        : await queryTopVoiceActors(limit, homeProjection);
    if (homeProjection && limit === 10) setPublicCacheHeaders(event, "discovery");
    return results;
  } catch (error) {
    console.error("Error in top-voice-actors:", error);
    throw createError({
      statusCode: 500,
      message: "Internal server error",
    });
  }
});
