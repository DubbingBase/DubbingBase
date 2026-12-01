import { isRecord } from "@app/shared-logic";
import * as v from "valibot";
import { ApiError } from "./errors";
import type { useSupabaseAdmin } from "../db/client";
import { errorCode } from "./credits";
import { characterName, CharacterLinkBody } from "./movie-characters";

/** A show character (the role of one TMDB credit in one show), as the character endpoints return it. */
export const ShowCharacter = v.object({
  show_character_id: v.string(),
  name: v.string(),
  /** TMDB's `credit_id` of this role in the show's credits (24 hex digits), not the person's id. */
  tmdb_credit_id: v.nullable(v.string()),
  /** The TVDB character this role stands for, when known. */
  tvdb_character_id: v.nullable(v.number()),
  wikidata_qid: v.nullable(v.string()),
  /** Last change; the API handles concurrency itself, so you never send it back. */
  updated_at: v.string(),
});

export const ShowCharacterWrite = v.object({
  ...ShowCharacter.entries,
  /** False when a role for that credit (or with that name) already existed and was returned as is. */
  created: v.boolean(),
});

/** A show character with the DubbingBase character it belongs to across titles. */
export const ShowCharacterLink = v.object({
  ...ShowCharacter.entries,
  /** The DubbingBase character (its page is `/characters/{id}` on the website); null when not linked. */
  character_id: v.nullable(v.string()),
  /** True when the call created that DubbingBase character. */
  created: v.boolean(),
});

/** The show character of a TMDB credit, with the credit it was found for. */
export const ShowCastLink = v.object({
  ...ShowCharacterLink.entries,
  /** The TMDB person who plays it. */
  tmdb_person_id: v.number(),
  person_name: v.string(),
  /** The character as TMDB names it for this show. */
  character: v.string(),
});

/** A TMDB credit id: 24 hexadecimal digits. */
export const tmdbCreditId = v.pipe(v.string(), v.regex(/^[0-9a-f]{24}$/));

export interface TmdbCreditRole {
  creditId: string;
  personId: number;
  personName: string;
  character: string;
}

/** The role of a TMDB credit id in a show's aggregate credits, or null when the show has no such credit. */
export function findTmdbCreditRole(credits: unknown, creditId: string): TmdbCreditRole | null {
  if (!isRecord(credits) || !Array.isArray(credits.cast)) return null;
  for (const entry of credits.cast) {
    if (!isRecord(entry) || typeof entry.id !== "number" || !Array.isArray(entry.roles)) continue;
    for (const role of entry.roles) {
      if (!isRecord(role) || role.credit_id !== creditId) continue;
      return {
        creditId,
        personId: entry.id,
        personName: typeof entry.name === "string" ? entry.name : "",
        character: typeof role.character === "string" ? characterName(role.character) : "",
      };
    }
  }
  return null;
}

/** Maps a failed show character RPC to an API error. */
export function showCharacterError(error: unknown, rpc: string): ApiError {
  switch (errorCode(error)) {
    case "42501":
      return new ApiError(403, "forbidden", "Not allowed to change show characters.");
    case "P0002":
      return new ApiError(404, "not_found", "Show not found.");
    case "22023":
      return new ApiError(
        422,
        "invalid_request",
        "The character fields are invalid, or the character already has this link.",
      );
    case "23503":
      return new ApiError(404, "not_found", "Show character not found.");
    case "23505":
      return new ApiError(
        409,
        "conflict",
        "That Idempotency-Key was already used for a different request, or the TMDB credit already belongs to another character of this show.",
      );
    case "55000":
    case "40001":
    case "PT409":
      return new ApiError(
        409,
        "conflict",
        "The character changed at the same time or is already linked to a character; read it and retry.",
      );
    default:
      console.error(`${rpc} failed`, errorCode(error));
      return new ApiError(500, "internal_error", "Internal server error.");
  }
}

type LinkBody = v.InferOutput<typeof CharacterLinkBody>;

/** Links a show character to an existing DubbingBase character, unlinks it, or creates one for it. */
export async function linkShowCharacter(
  supabase: ReturnType<typeof useSupabaseAdmin>,
  userId: string,
  role: { id: string; updated_at: string },
  body: LinkBody,
  idempotencyKey: string,
): Promise<v.InferOutput<typeof ShowCharacterLink>> {
  if (body.create_character !== undefined) {
    const { data, error } = await supabase.rpc("api_create_character_for_show_character", {
      p_actor_id: userId,
      p_request_id: idempotencyKey,
      p_show_character_id: role.id,
      p_expected_updated_at: role.updated_at,
      ...(body.create_character.name === undefined ? {} : { p_name: body.create_character.name }),
    });
    if (error) throw showCharacterError(error, "api_create_character_for_show_character");
    return v.parse(ShowCharacterLink, data);
  }

  const characterId = body.character_id ?? null;
  if (characterId !== null) {
    const { data: character, error: characterReadError } = await supabase
      .from("characters")
      .select("id")
      .eq("id", characterId)
      .maybeSingle();
    if (characterReadError) throw characterReadError;
    if (!character) {
      throw new ApiError(422, "invalid_reference", "DubbingBase character not found.");
    }
  }
  const { data, error } = await supabase.rpc("api_set_show_character_character", {
    p_actor_id: userId,
    p_request_id: idempotencyKey,
    p_show_character_id: role.id,
    p_expected_updated_at: role.updated_at,
    p_character_id: characterId,
  });
  if (error) throw showCharacterError(error, "api_set_show_character_character");
  return v.parse(ShowCharacterLink, data);
}
