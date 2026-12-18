import { cachePublicData } from "../../utils/cache/public-data";
import { setPublicCacheHeaders } from "../../utils/cache/http";
import { isVoiceActorRecord } from "../../utils/voice-actor-record";
import { useSupabaseAdmin } from "../../utils/db/client";

async function queryTrendingVoiceActors(
  limit: number,
  months: number,
  homeProjection: boolean,
  useThirtyDayWindow: boolean,
) {
  const supabase = useSupabaseAdmin();
  const startedAt = performance.now();
  const { data, error } = await supabase.rpc(
    "get_trending_voice_actors",
    useThirtyDayWindow
      ? { limit_param: limit, since_param: new Date(Date.now() - 30 * 86_400_000).toISOString() }
      : { limit_param: limit, months_param: months },
  );

  if (useThirtyDayWindow && !import.meta.dev) {
    console.info("trending_voice_actors_30d", {
      rpcMs: Math.round(performance.now() - startedAt),
      success: !error,
    });
  }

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
        work_count: result.work_count,
        profile_picture: profilePicture,
      };
    }

    return {
      ...result.voice_actor,
      work_count: result.work_count,
      profile_picture: profilePicture,
    };
  });
}

const loadHomeTrendingVoiceActors = cachePublicData("trending-voice-actors-home", () =>
  queryTrendingVoiceActors(10, 6, true, true),
);

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const limit = query.limit === undefined ? 10 : Number(query.limit);
  const months = query.months === undefined ? 6 : Number(query.months);
  const homeProjection = query.projection === "home";

  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw createError({
      statusCode: 400,
      message: "Limit must be a number between 1 and 100",
    });
  }

  if (!Number.isInteger(months) || months < 1 || months > 24) {
    throw createError({
      statusCode: 400,
      message: "Months must be a number between 1 and 24",
    });
  }
  try {
    const useThirtyDayWindow = homeProjection && query.months === undefined;
    // The default homepage rail is the one shape every visitor requests, so share it between CDN misses.
    const sharedHomeRail = useThirtyDayWindow && limit === 10;
    const results = sharedHomeRail
      ? await loadHomeTrendingVoiceActors()
      : await queryTrendingVoiceActors(limit, months, homeProjection, useThirtyDayWindow);
    if (sharedHomeRail) setPublicCacheHeaders(event, "discovery");
    return results;
  } catch (error: unknown) {
    console.error("Error in trending voice actors:", error);
    throw createError({
      statusCode: 500,
      message: "Internal server error",
    });
  }
});
