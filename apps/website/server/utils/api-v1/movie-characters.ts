import { isRecord } from "@app/shared-logic";
import * as v from "valibot";
import { ApiError } from "./errors";
import type { useSupabaseAdmin } from "../db/client";
import { errorCode } from "./credits";

/** A movie character (the role of a TMDB cast entry in one film), as the character endpoints return it. */
export const MovieCharacter = v.object({
  movie_character_id: v.string(),
  name: v.string(),
  /** TMDB's `cast_id` of the entry this role stands for (not the person's TMDB id). */
  tmdb_cast_id: v.nullable(v.number()),
  /** The TVDB character this role stands for, when known. */
  tvdb_character_id: v.nullable(v.number()),
  wikidata_qid: v.nullable(v.string()),
  /** Last change; the API handles concurrency itself, so you never send it back. */
  updated_at: v.string(),
});

export const MovieCharacterWrite = v.object({
  ...MovieCharacter.entries,
  /** False when a role for that cast entry (or with that name) already existed and was returned as is. */
  created: v.boolean(),
});

/** A movie character with the DubbingBase character it belongs to across titles. */
export const MovieCharacterLink = v.object({
  ...MovieCharacter.entries,
  /** The DubbingBase character (its page is `/characters/{id}` on the website); null when not linked. */
  character_id: v.nullable(v.string()),
  /** True when the call created that DubbingBase character. */
  created: v.boolean(),
});

/** The movie character of a TMDB cast entry, with the entry it was found for. */
export const MovieCastLink = v.object({
  ...MovieCharacterLink.entries,
  /** The TMDB person who plays it. */
  tmdb_person_id: v.number(),
  person_name: v.string(),
  /** The character as TMDB names it for this movie. */
  character: v.string(),
});

export interface TmdbCastEntry {
  castId: number;
  personId: number;
  personName: string;
  character: string;
}

/** TMDB credits `character` often reads "Ratchet (voice)"; the role is the character, not the credit. */
export function characterName(value: string): string {
  return value.replace(/\s*\((?:voice|voix)\)\s*$/i, "").trim();
}

/** The cast entry of a TMDB movie credits response, or null when the movie has no such entry. */
export function findTmdbCastEntry(credits: unknown, castId: number): TmdbCastEntry | null {
  if (!isRecord(credits) || !Array.isArray(credits.cast)) return null;
  for (const entry of credits.cast) {
    if (!isRecord(entry) || entry.cast_id !== castId || typeof entry.id !== "number") continue;
    return {
      castId,
      personId: entry.id,
      personName: typeof entry.name === "string" ? entry.name : "",
      character: typeof entry.character === "string" ? characterName(entry.character) : "",
    };
  }
  return null;
}

/**
 * A request id for a second database operation of the same API request (the first one uses the
 * `Idempotency-Key`), stable across retries so a retry replays both.
 */
export async function derivedRequestId(key: string, label: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${label}:${key}`)),
  );
  const bytes = digest.slice(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Maps a failed movie character RPC to an API error. */
export function movieCharacterError(error: unknown, rpc: string): ApiError {
  switch (errorCode(error)) {
    case "42501":
      return new ApiError(403, "forbidden", "Not allowed to change movie characters.");
    case "P0002":
      return new ApiError(404, "not_found", "Movie not found.");
    case "22023":
      return new ApiError(
        422,
        "invalid_request",
        "The character fields are invalid, or the character already has this link.",
      );
    case "23503":
      return new ApiError(404, "not_found", "Movie character not found.");
    case "23505":
      return new ApiError(
        409,
        "conflict",
        "That Idempotency-Key was already used for a different request, or the TMDB cast entry already belongs to another character of this movie.",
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

const characterUuid = v.pipe(v.string(), v.uuid(), v.toLowerCase());

/** What a link request sends: an existing DubbingBase character (null unlinks), or a character to create. */
export const CharacterLinkBody = v.pipe(
  v.strictObject({
    /** The DubbingBase character to link to; null unlinks. */
    character_id: v.optional(v.nullable(characterUuid)),
    /** Create a DubbingBase character and link to it. */
    create_character: v.optional(
      v.strictObject({
        name: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300))),
      }),
    ),
  }),
  v.check(
    (body) => (body.character_id !== undefined) !== (body.create_character !== undefined),
    "give either character_id or create_character",
  ),
);

type LinkBody = v.InferOutput<typeof CharacterLinkBody>;

/** Links a movie character to an existing DubbingBase character, unlinks it, or creates one for it. */
export async function linkMovieCharacter(
  supabase: ReturnType<typeof useSupabaseAdmin>,
  userId: string,
  role: { id: string; updated_at: string },
  body: LinkBody,
  idempotencyKey: string,
): Promise<v.InferOutput<typeof MovieCharacterLink>> {
  if (body.create_character !== undefined) {
    const { data, error } = await supabase.rpc("api_create_character_for_movie_character", {
      p_actor_id: userId,
      p_request_id: idempotencyKey,
      p_movie_character_id: role.id,
      p_expected_updated_at: role.updated_at,
      ...(body.create_character.name === undefined ? {} : { p_name: body.create_character.name }),
    });
    if (error) throw movieCharacterError(error, "api_create_character_for_movie_character");
    return v.parse(MovieCharacterLink, data);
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
  const { data, error } = await supabase.rpc("api_set_movie_character_character", {
    p_actor_id: userId,
    p_request_id: idempotencyKey,
    p_movie_character_id: role.id,
    p_expected_updated_at: role.updated_at,
    p_character_id: characterId,
  });
  if (error) throw movieCharacterError(error, "api_set_movie_character_character");
  return v.parse(MovieCharacterLink, data);
}
