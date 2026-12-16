import { cachePublicData } from "../utils/cache/public-data";
import { setPublicCacheHeaders } from "../utils/cache/http";
import { useSupabaseAdmin } from "../utils/db/client";
import type { Tables } from "@app/shared-logic";

type VoiceActorDirectoryRow = Pick<
  Tables<"voice_actors">,
  "id" | "firstname" | "lastname" | "profile_picture"
>;

function toDirectoryPage(data: VoiceActorDirectoryRow[] | null, count: number | null) {
  return {
    voice_actors: (data ?? []).map((actor) => ({
      id: actor.id,
      firstname: actor.firstname,
      lastname: actor.lastname,
      profile_picture_url: actor.profile_picture,
    })),
    total: count ?? 0,
  };
}

async function queryVoiceActorDirectory(
  supabaseAdmin: ReturnType<typeof useSupabaseAdmin>,
  limit: number,
  offset: number,
  searchQuery?: string,
) {
  const columns = "id, firstname, lastname, profile_picture";
  const search = searchQuery?.trim();
  if (search) {
    // A search ranks by relevance (accents, word order and typos are tolerated) and keeps the best 100 matches.
    const { data, count, error } = await supabaseAdmin
      .rpc("search_voice_actors", { p_query: search, p_limit: 100 }, { count: "exact" })
      .select(columns)
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return toDirectoryPage(data, count);
  }

  const { data, count, error } = await supabaseAdmin
    .from("voice_actors")
    .select(columns, { count: "exact" })
    .order("lastname", { ascending: true })
    .order("firstname", { ascending: true })
    .range(offset, offset + limit - 1);

  if (error) throw error;

  return toDirectoryPage(data, count);
}

const loadVoiceActorDirectory = cachePublicData("voice-actor-directory", (limit: number) =>
  queryVoiceActorDirectory(useSupabaseAdmin(), limit, 0),
);

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const searchQuery = typeof query.query === "string" ? query.query : undefined;
  const directoryView = query.view === "directory";
  const requestedLimit = Number.parseInt(String(query.limit), 10);
  const requestedOffset = Number.parseInt(String(query.offset), 10);
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 100) : 100;
  const offset = Number.isFinite(requestedOffset) ? Math.max(requestedOffset, 0) : 0;

  const supabaseAdmin = event.context.supabaseAdmin || useSupabaseAdmin();

  try {
    if (!directoryView && searchQuery?.trim()) {
      // Same relevance-ranked search, full rows.
      const { data, count, error } = await supabaseAdmin
        .rpc(
          "search_voice_actors",
          { p_query: searchQuery.trim(), p_limit: 100 },
          { count: "exact" },
        )
        .range(offset, offset + limit - 1);
      if (error) throw error;
      return { voice_actors: data, total: count ?? 0 };
    }

    if (directoryView) {
      if (!searchQuery?.trim() && offset === 0 && limit === 48 && !event.context.supabaseAdmin) {
        const directory = await loadVoiceActorDirectory(limit);
        setPublicCacheHeaders(event, "discovery");
        return directory;
      }
      return await queryVoiceActorDirectory(supabaseAdmin, limit, offset, searchQuery);
    }

    const queryBuilder = supabaseAdmin.from("voice_actors").select("*", { count: "exact" });

    const { data, count, error } = await queryBuilder
      .order("lastname", { ascending: true })
      .order("firstname", { ascending: true })
      .range(offset, offset + limit - 1);

    if (error) throw error;

    return { voice_actors: data, total: count ?? 0 };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "An unknown error occurred";
    throw createError({ statusCode: 500, message: errorMessage });
  }
});
