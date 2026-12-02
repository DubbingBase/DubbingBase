import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@app/shared-logic";

/**
 * Whether an admin has linked at least one account to this voice actor, which is what makes a
 * profile "claimed". Only this yes/no leaves the server: the links themselves are private, so
 * visitors never learn which account owns a profile.
 */
export async function isVoiceActorClaimed(
  supabase: SupabaseClient<Database>,
  voiceActorId: number,
): Promise<boolean> {
  const { count, error } = await supabase
    .from("user_voice_actor_links")
    .select("id", { count: "exact", head: true })
    .eq("voice_actor_id", voiceActorId);
  if (error) throw error;
  return (count ?? 0) > 0;
}

/** Whether this account is linked to this voice actor, so it owns the profile. */
export async function isLinkedToVoiceActor(
  supabase: SupabaseClient<Database>,
  userId: string,
  voiceActorId: number,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("user_voice_actor_links")
    .select("id")
    .eq("user_id", userId)
    .eq("voice_actor_id", voiceActorId)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}
