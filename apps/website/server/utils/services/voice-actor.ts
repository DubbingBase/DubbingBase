import { requireDubbingLanguage } from "../dubbing-language";
import { useSupabaseAdmin } from "../db/client";
import { invalidateKnownContentIds } from "../db/known-content-ids";
import type { DubbingLanguage } from "@app/shared-logic";
import type { Json } from "@app/supabase/types";
import { readProperty } from "@app/shared-logic";

export interface WikipediaCredit {
  firstname: string;
  lastname: string;
  originalActor: string;
  sourceCharacterName: string | null;
  sourceRoleName?: string;
  actorId: number | null;
  legacyActorId?: number;
  role: { reference: string; name: string } | null;
}

export interface WikipediaCreditSource {
  language: string;
  pageId: number;
  revisionId: number;
}

export interface AppliedWikipediaCredits {
  newVoiceActors: number;
  creditsAdded: number;
  creditsOverlapped: number;
  creditsPending: number;
}

function readCount(value: unknown, key: string): number {
  if (typeof value !== "object" || value === null) return 0;
  const count = readProperty(value, key);
  return typeof count === "number" && Number.isInteger(count) && count >= 0 ? count : 0;
}

/** Persist the verified roles, their credits, and unresolved evidence in one transaction. */
export async function applyWikipediaCredits(
  contentId: number,
  contentType: "movie" | "tv" | "video_game",
  dubbingLanguage: DubbingLanguage,
  source: WikipediaCreditSource,
  credits: WikipediaCredit[],
): Promise<AppliedWikipediaCredits> {
  requireDubbingLanguage(dubbingLanguage);
  if (credits.length === 0) {
    return { newVoiceActors: 0, creditsAdded: 0, creditsOverlapped: 0, creditsPending: 0 };
  }

  const payload: Json = credits.map((credit) => ({
    firstname: credit.firstname,
    lastname: credit.lastname,
    original_actor: credit.originalActor,
    source_character_name: credit.sourceCharacterName,
    ...(credit.sourceRoleName ? { source_role_name: credit.sourceRoleName } : {}),
    actor_id: credit.actorId,
    ...(credit.legacyActorId !== undefined ? { legacy_actor_id: credit.legacyActorId } : {}),
    role_reference: credit.role?.reference ?? null,
    role_name: credit.role?.name ?? null,
  }));
  const supabase = useSupabaseAdmin();
  const { data, error } = await supabase.rpc("apply_wikipedia_credits", {
    p_content_id: contentId,
    p_content_type: contentType,
    p_language: dubbingLanguage,
    p_wikipedia_language: source.language,
    p_page_id: source.pageId,
    p_revision_id: source.revisionId,
    p_credits: payload,
  });

  if (error) throw error;
  await invalidateKnownContentIds();
  return {
    newVoiceActors: readCount(data, "new_voice_actors"),
    creditsAdded: readCount(data, "credits_added"),
    creditsOverlapped: readCount(data, "credits_overlapped"),
    creditsPending: readCount(data, "credits_pending"),
  };
}

export async function upsertStudio(name: string, logo_url?: string) {
  const supabase = useSupabaseAdmin();
  const trimmedName = name.trim();

  const { data: existing, error: selectError } = await supabase
    .from("companies")
    .select("id")
    .ilike("name", trimmedName)
    .maybeSingle();

  if (selectError) throw selectError;
  if (existing) {
    return { data: existing, inserted: false };
  }

  const { data, error } = await supabase
    .from("companies")
    .insert({
      name: trimmedName,
      logo_url,
    })
    .select()
    .single();

  if (error) throw error;
  return { data, inserted: true };
}
