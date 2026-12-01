import { eqMediaRef, MEDIA_FILTER_EMBED } from "@app/shared-logic";
import type { ShowRoleOption } from "~/utils/show-character-plan";

/** The roles registered for a show (its TMDB credits and the characters credits name). */
export function useShowCharacterRoles() {
  const supabase = useSupabaseClient();

  async function fetchShowRoles(tmdbShowId: number): Promise<ShowRoleOption[]> {
    const { data, error } = await eqMediaRef(
      supabase
        .from("show_characters")
        .select(`id, name, tmdb_credit_id, tvdb_character_id, ${MEDIA_FILTER_EMBED}`),
      "tv",
      tmdbShowId,
    );
    if (error) throw error;
    return (data ?? []).map((role) => ({
      id: role.id,
      name: role.name,
      tmdb_credit_id: role.tmdb_credit_id,
      tvdb_character_id: role.tvdb_character_id,
    }));
  }

  return { fetchShowRoles };
}
