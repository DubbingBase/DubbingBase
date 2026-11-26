import type { IgdbCharacter, Tables } from "@app/shared-logic";
import { useSupabaseAdmin } from "./db/client";

// `igdb_game_id` is the IGDB id of the character's game (the database stores the game's `media_id`).
type LocalGameCharacter = Pick<
  Tables<"game_characters">,
  "id" | "name" | "igdb_character_id" | "wikidata_qid" | "updated_at" | "character_id"
> & { igdb_game_id: number; cast_rank: number | null };

export interface ResolvedGameCharacter extends Omit<IgdbCharacter, "id"> {
  id: number | null;
  stable_id: string;
  game_character_id: string | null;
  /** The DubbingBase character this role is linked to, when an editor linked it. */
  character_id: string | null;
  igdb_character_id: number | null;
  wikidata_qid: string | null;
  identity_source: "igdb" | "local";
  local_name: string | null;
  local_updated_at: string | null;
  igdb_candidate_ids: number[];
  /** Position in the game's cast order (local characters only); null when unranked. */
  cast_rank: number | null;
}

export function mergeGameCharacters(
  igdbCharacters: readonly IgdbCharacter[],
  localCharacters: readonly LocalGameCharacter[],
): ResolvedGameCharacter[] {
  const igdbById = new Map(igdbCharacters.map((character) => [character.id, character]));
  const linkedIgdbIds = new Set(
    localCharacters.flatMap((local) =>
      local.igdb_character_id && igdbById.has(local.igdb_character_id)
        ? [local.igdb_character_id]
        : [],
    ),
  );
  const resolved: ResolvedGameCharacter[] = [];

  for (const local of localCharacters) {
    const linkedCharacter = local.igdb_character_id
      ? igdbById.get(local.igdb_character_id)
      : undefined;
    const nameKey = local.name.normalize("NFKC").trim().toLowerCase();
    const candidateIds = local.igdb_character_id
      ? []
      : igdbCharacters
          .filter(
            (character) =>
              !linkedIgdbIds.has(character.id) &&
              character.name.normalize("NFKC").trim().toLowerCase() === nameKey,
          )
          .map((character) => character.id);

    resolved.push({
      ...(linkedCharacter ?? {}),
      id: linkedCharacter?.id ?? null,
      name: linkedCharacter?.name ?? local.name,
      games: linkedCharacter?.games ?? [local.igdb_game_id],
      stable_id: `game_character:${local.id}`,
      game_character_id: local.id,
      character_id: local.character_id,
      igdb_character_id: local.igdb_character_id,
      wikidata_qid: local.wikidata_qid,
      identity_source: "local",
      local_name: local.name,
      local_updated_at: local.updated_at,
      igdb_candidate_ids: candidateIds,
      cast_rank: local.cast_rank,
    });
  }

  for (const character of igdbCharacters) {
    if (linkedIgdbIds.has(character.id)) continue;
    resolved.push({
      ...character,
      stable_id: `igdb_character:${character.id}`,
      game_character_id: null,
      character_id: null,
      igdb_character_id: character.id,
      wikidata_qid: null,
      identity_source: "igdb",
      local_name: null,
      local_updated_at: null,
      igdb_candidate_ids: [],
      cast_rank: null,
    });
  }

  return resolved.sort(
    (left, right) =>
      left.name.localeCompare(right.name) || left.stable_id.localeCompare(right.stable_id),
  );
}

export async function loadGameCharacterCatalog(
  event: Parameters<typeof useSupabaseAdmin>[0],
  gameId: number,
  loadIgdbCharacters: () => Promise<IgdbCharacter[]>,
) {
  let igdbCharacters: IgdbCharacter[] = [];
  let providerStatus: "available" | "unavailable" = "available";
  try {
    igdbCharacters = await loadIgdbCharacters();
  } catch (error) {
    providerStatus = "unavailable";
    console.error("Failed to load IGDB game characters", {
      gameId,
      error: error instanceof Error ? error.name : "UnknownError",
    });
  }

  let localCharacters: LocalGameCharacter[] = [];
  let localStatus: "available" | "unavailable" = "available";
  try {
    const { data, error } = await useSupabaseAdmin(event)
      .from("game_characters")
      .select(
        "id, name, igdb_character_id, wikidata_qid, updated_at, character_id, cast_order:game_cast_order_entries(position), media:media_id!inner(content_id)",
      )
      .eq("media.kind", "video_game")
      .eq("media.content_id", gameId)
      .order("name")
      .order("id");

    if (error) throw error;
    localCharacters = data.map(({ media: _media, cast_order: castOrder, ...character }) => ({
      ...character,
      cast_rank: castOrder?.position ?? null,
      igdb_game_id: gameId,
    }));
  } catch (error) {
    localStatus = "unavailable";
    console.error("Failed to load local game characters", {
      gameId,
      error: error instanceof Error ? error.name : "UnknownError",
    });
  }

  return {
    characters: mergeGameCharacters(igdbCharacters, localCharacters),
    providerStatus,
    localStatus,
  };
}
