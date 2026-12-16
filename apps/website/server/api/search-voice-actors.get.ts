import { useSupabaseAdmin } from "../utils/db/client";

async function searchVoiceActors(
  supabaseAdmin: ReturnType<typeof useSupabaseAdmin>,
  query: string,
  limit = 10,
  useAdminSearchProjection = false,
) {
  const search = supabaseAdmin.rpc("search_voice_actors", { p_query: query, p_limit: limit });
  const { data, error } = await (useAdminSearchProjection
    ? search.select(
        "id, firstname, lastname, bio, nationality, date_of_birth, tmdb_id, wikidata_id, profile_picture",
      )
    : search);
  if (error) throw error;
  return data;
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const searchQuery = query.query;
  const limit = query.limit ? Number(query.limit) : 10;

  if (!searchQuery || typeof searchQuery !== "string") {
    throw createError({
      statusCode: 400,
      message: "Query parameter is required",
    });
  }

  const supabaseAdmin = event.context.supabaseAdmin || useSupabaseAdmin();

  try {
    return await searchVoiceActors(
      supabaseAdmin,
      searchQuery,
      limit,
      query.projection === "admin-search",
    );
  } catch (error) {
    console.error("Error in search-voice-actors route:", error);
    throw createError({
      statusCode: 500,
      message: "Internal server error",
    });
  }
});
