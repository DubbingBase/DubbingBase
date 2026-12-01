import { isPictureLicense, type PictureCredit } from "@app/shared-logic";

/** Reads the credit of a stored voice actor picture from the public `images` table. */
export function useVoiceActorPictureCredit() {
  const supabase = useSupabaseClient();

  async function getPictureCredit(path: string): Promise<PictureCredit | null> {
    const { data, error } = await supabase
      .from("images")
      .select("author, source_url, license")
      .eq("bucket", "voice_actor_profile_pictures")
      .eq("path", path)
      .maybeSingle();
    if (error) throw error;
    if (!data || !isPictureLicense(data.license)) return null;
    return { author: data.author, sourceUrl: data.source_url, license: data.license };
  }

  return { getPictureCredit };
}
