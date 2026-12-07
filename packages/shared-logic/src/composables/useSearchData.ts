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
  product_line?: string;
  video_id?: string | null;
  overview?: string;
};

export type SearchMediaType = SearchResult["media_type"];

export const searchMediaTypes: readonly SearchMediaType[] = [
  "movie",
  "tv",
  "person",
  "voice_actor",
  "character",
  "video_game",
  "audiobook",
  "podcast",
  "advertisement",
  "toy",
];

export interface SearchPageData {
  results: SearchResult[];
  cached: Array<{ type: SearchMediaType; maxAgeMs: number; results: SearchResult[] }>;
  timedOut?: boolean;
}

export async function fetchSearchPageData(
  query: string,
  signal?: AbortSignal,
  locale?: string,
  type?: SearchMediaType,
): Promise<SearchPageData> {
  const trimmedQuery = query.trim();
  if (trimmedQuery.length < 2) return { results: [], cached: [] };

  return $fetch<SearchPageData>("/api/search", {
    query: { query: trimmedQuery, projection: "search-page-with-cached", locale, type },
    signal,
    ...(type ? {} : { retry: 0 }),
  });
}
