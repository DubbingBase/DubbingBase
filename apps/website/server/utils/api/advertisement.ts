import type { Advertisement } from "@app/shared-logic";
import { useSupabaseAdmin } from "../db/client";

export class AdvertisementClient {
  async searchAdvertisements(
    query: string,
    limit = 15,
    signal?: AbortSignal,
  ): Promise<Advertisement[]> {
    if (!query || query.trim().length < 2) return [];

    try {
      const supabase = useSupabaseAdmin();
      // Search in dubbing projects or custom ads stored in the database
      const search = supabase
        .from("dubbing_projects")
        .select("media_id, created_at, studios:companies(name), media:media_id!inner(kind)")
        .eq("media.kind", "advertisement")
        .limit(limit);
      if (signal) search.abortSignal(signal);
      const { data, error } = await search;
      if (error) throw error;

      if (!data) return [];

      return data.map((item): Advertisement => ({
        id: item.media_id,
        title: `Spot Publicitaire #${item.media_id}`,
        brand: item.studios?.name || "Marque inconnue",
        media_type: "advertisement",
      }));
    } catch (err) {
      if (!signal?.aborted) console.error("Advertisement search failed:", err);
      throw err;
    }
  }

  async getAdvertisement(id: number): Promise<Advertisement | null> {
    try {
      const supabase = useSupabaseAdmin();
      const { data: project, error } = await supabase
        .from("dubbing_projects")
        .select("*, studios:companies(id, name), media:media_id!inner(kind)")
        .eq("media_id", id)
        .eq("media.kind", "advertisement")
        .order("created_at", { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      if (!project) return null;

      return {
        id,
        title: `Spot Publicitaire #${id}`,
        brand: project.studios?.name || "Campagne publicitaire",
        media_type: "advertisement" as const,
        year: project.created_at ? new Date(project.created_at).getFullYear() : undefined,
      };
    } catch (err) {
      console.error(`Failed to fetch advertisement #${id}:`, err);
      throw err;
    }
  }
}
