export type SearchResult = {
  id: number | string;
  media_type:
    | "movie"
    | "tv"
    | "person"
    | "voice_actor"
    | "character"
    | "video_game"
    | "audiobook"
    | "advertisement"
    | "podcast"
    | "toy";
  title?: string;
  name?: string;
  voice_actor_name?: string;
  firstname?: string;
  lastname?: string;
  profile_path?: string;
  profile_picture?: string | null;
  poster_path?: string;
  popularity?: number;
  score?: number;
  release_date?: string;
  first_air_date?: string;
  first_release_date?: number;
  original_title?: string;
  original_name?: string;
  cover?: { image_id?: string; url?: string };
  author_name?: string;
  authors?: Array<{ name: string }>;
  brand?: string;
  manufacturer?: string;
  studio_names?: string[];
  product_line?: string;
  video_id?: string | null;
  overview?: string;
};

export async function fetchSearchData(
  query: string,
  signal?: AbortSignal,
  locale?: string,
): Promise<SearchResult[]> {
  const trimmedQuery = query.trim();
  if (trimmedQuery.length < 2) return [];

  const data = await $fetch<SearchResult[]>("/api/search", {
    query: { query: trimmedQuery, projection: "search-page", locale },
    signal,
  });
  return data || [];
}
