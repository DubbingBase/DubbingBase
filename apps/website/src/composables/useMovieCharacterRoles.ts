import { eqMediaRef, MEDIA_FILTER_EMBED } from "@app/shared-logic";
import type { MovieRoleOption } from "~/utils/movie-character-plan";

/** The roles registered for a film (its TMDB cast entries and the characters credits name). */
export function useMovieCharacterRoles() {
  const supabase = useSupabaseClient();

  async function fetchMovieRoles(tmdbMovieId: number): Promise<MovieRoleOption[]> {
    const { data, error } = await eqMediaRef(
      supabase
        .from("movie_characters")
        .select(`id, name, tmdb_cast_id, tvdb_character_id, ${MEDIA_FILTER_EMBED}`),
      "movie",
      tmdbMovieId,
    );
    if (error) throw error;
    return (data ?? []).map((role) => ({
      id: role.id,
      name: role.name,
      tmdb_cast_id: role.tmdb_cast_id,
      tvdb_character_id: role.tvdb_character_id,
    }));
  }

  return { fetchMovieRoles };
}
