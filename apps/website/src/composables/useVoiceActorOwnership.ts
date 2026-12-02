/**
 * Whether the signed-in account is the one linked to a voice actor profile, which makes it the
 * profile's owner. A user can read only their own link (the table is private), so this answers
 * "is it me?" and never exposes who owns a profile.
 */
export function useVoiceActorOwnership() {
  const supabase = useSupabaseClient();

  async function isLinkedTo(userId: string, voiceActorId: number): Promise<boolean> {
    const { data, error } = await supabase
      .from("user_voice_actor_links")
      .select("id")
      .eq("user_id", userId)
      .eq("voice_actor_id", voiceActorId)
      .maybeSingle();
    if (error) throw error;
    return data !== null;
  }

  return { isLinkedTo };
}
