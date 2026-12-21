export function useContributionHub() {
  const supabase = useSupabaseClient();

  async function fetchScore(userId: string): Promise<number> {
    const pageSize = 500;
    let score = 0;
    let lastId: string | undefined;

    while (true) {
      const query = supabase
        .from("audit_logs")
        .select("id,points_awarded")
        .eq("user_id", userId)
        .is("reverted_at", null)
        .gt("points_awarded", 0)
        .order("id")
        .limit(pageSize);
      const { data, error } = await (lastId ? query.gt("id", lastId) : query);
      if (error) throw error;

      for (const entry of data) {
        score += entry.points_awarded ?? 0;
      }

      lastId = data.at(-1)?.id;
      if (data.length < pageSize || !lastId) return score;
    }
  }

  async function fetchRecentActivity() {
    // The RPC limits raw audit rows before PostgREST applies the feed filters.
    const { data, error } = await supabase
      .rpc("get_recent_contributions", { limit_param: 100 })
      .gt("points_awarded", 0)
      .neq("entity_name", "Unknown")
      .order("created_at", { ascending: false, nullsFirst: false })
      .order("id")
      .limit(10);

    if (error) throw error;
    return data;
  }

  return { fetchScore, fetchRecentActivity };
}
