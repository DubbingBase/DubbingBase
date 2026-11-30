import type { H3Event } from "h3";
import {
  MEDIA_EMBED,
  mediaRefFromEmbed,
  parseCharacterLabels,
  resolveCharacterName,
  type CharacterLabels,
} from "@app/shared-logic";
import { useIgdbClient } from ".";
import { useSupabaseAdmin } from "./db/client";
import { gameCharacterError } from "./game-character-validation";

/** A BCP 47-like locale tag from the query string; anything else is ignored. */
export function parseLocaleQuery(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(value)
    ? value
    : undefined;
}

/** Map a controlled identity function's error to the HTTP error the website returns. */
export function throwCharacterRpcError(error: { code: string }, action: string): never {
  if (error.code === "42501") {
    throw gameCharacterError(403, `${action} is not authorized`);
  }
  if (["23505", "55000", "40001", "PT409"].includes(error.code)) {
    throw gameCharacterError(409, `${action} conflicts with a newer change; reload and retry`);
  }
  if (["22023", "23503", "22P02", "22003"].includes(error.code)) {
    throw gameCharacterError(422, `${action} is invalid`);
  }
  console.error("Controlled character identity write failed", { action, code: error.code });
  throw gameCharacterError(500, `${action} failed; no changes were saved`);
}

export interface CharacterPageCredit {
  id: number;
  language: string | null;
  studio: string | null;
  voiceActor: { id: number; firstname: string | null; lastname: string | null } | null;
  performance: string | null;
  note: string | null;
}

export interface CharacterPageRole {
  id: string;
  name: string;
  igdbCharacterId: number | null;
  image: string | null;
  credits: CharacterPageCredit[];
}

export interface CharacterPageAppearance {
  mediaId: number;
  contentType: "video_game";
  contentId: number;
  title: string | null;
  roles: CharacterPageRole[];
}

export interface CharacterPage {
  id: string;
  name: string;
  defaultName: string;
  localizedNames: CharacterLabels;
  updatedAt: string;
  image: string | null;
  appearances: CharacterPageAppearance[];
}

const CHARACTER_PAGE_CREDIT_SELECT = `id, game_character_id, performance, note,
  voice_actor:voice_actors(id, firstname, lastname),
  project:dubbing_projects(id, language, studio_data:studios(id, name))`;

interface ProviderGameDetails {
  title: string | null;
  images: Map<number, string>;
}

/**
 * Optional IGDB enrichment (game title and portraits). Failures leave the DubbingBase data intact:
 * the appearances and credits never depend on this call.
 */
async function loadProviderDetails(
  games: readonly { contentId: number; igdbCharacterIds: readonly number[] }[],
): Promise<Map<number, ProviderGameDetails>> {
  const details = new Map<number, ProviderGameDetails>();
  const igdb = useIgdbClient();
  // Workers keep about six outbound connections open; more only queues.
  for (let start = 0; start < games.length; start += 6) {
    await Promise.all(
      games.slice(start, start + 6).map(async ({ contentId, igdbCharacterIds }) => {
        const [game, characters] = await Promise.allSettled([
          igdb.getGame(contentId, true),
          igdbCharacterIds.length > 0 ? igdb.getGameCharacters(contentId) : Promise.resolve([]),
        ]);
        const images = new Map<number, string>();
        if (characters.status === "fulfilled") {
          for (const character of characters.value) {
            const imageId = character.mug_shot?.image_id;
            if (igdbCharacterIds.includes(character.id) && imageId) {
              images.set(character.id, imageId);
            }
          }
        }
        details.set(contentId, {
          title: game.status === "fulfilled" ? (game.value?.name ?? null) : null,
          images,
        });
        if (game.status === "rejected" || characters.status === "rejected") {
          console.error("Failed to load IGDB details for a character page", { contentId });
        }
      }),
    );
  }
  return details;
}

/**
 * The global character page: its name, the roles linked to it by explicit id (including roles with no
 * credits), grouped by game, and the stored credits of those roles. Everything but titles and portraits
 * comes from DubbingBase, so a provider outage cannot remove an appearance or a credit.
 */
export async function loadCharacterPage(
  event: H3Event,
  characterId: string,
  locale: string | undefined,
): Promise<CharacterPage | null> {
  const supabase = useSupabaseAdmin(event);
  const { data: character, error } = await supabase
    .from("characters")
    .select("id, name, localized_names, updated_at")
    .eq("id", characterId)
    .maybeSingle();
  if (error) throw gameCharacterError(500, "Character could not be loaded");
  if (!character) return null;

  const { data: roles, error: rolesError } = await supabase
    .from("game_characters")
    .select(`id, name, igdb_character_id, ${MEDIA_EMBED}`)
    .eq("character_id", characterId)
    .order("name")
    .order("id");
  if (rolesError) throw gameCharacterError(500, "Character appearances could not be loaded");

  const roleIds = roles.map((role) => role.id);
  const { data: works, error: worksError } =
    roleIds.length === 0
      ? { data: [], error: null }
      : await supabase
          .from("work")
          .select(CHARACTER_PAGE_CREDIT_SELECT)
          .in("game_character_id", roleIds)
          .order("id");
  if (worksError) throw gameCharacterError(500, "Character credits could not be loaded");

  const creditsByRole = new Map<string, CharacterPageCredit[]>();
  for (const work of works) {
    if (!work.game_character_id) continue;
    const credits = creditsByRole.get(work.game_character_id) ?? [];
    credits.push({
      id: work.id,
      language: work.project?.language ?? null,
      studio: work.project?.studio_data?.name ?? null,
      voiceActor: work.voice_actor ?? null,
      performance: work.performance,
      note: work.note,
    });
    creditsByRole.set(work.game_character_id, credits);
  }

  const gamesByMedia = new Map<
    number,
    { contentId: number; igdbCharacterIds: number[]; roles: typeof roles }
  >();
  for (const role of roles) {
    const ref = mediaRefFromEmbed(role.media);
    if (!ref || ref.contentType !== "video_game") continue;
    const game = gamesByMedia.get(ref.mediaId) ?? {
      contentId: ref.contentId,
      igdbCharacterIds: [],
      roles: [],
    };
    game.roles.push(role);
    if (role.igdb_character_id !== null) game.igdbCharacterIds.push(role.igdb_character_id);
    gamesByMedia.set(ref.mediaId, game);
  }

  let provider = new Map<number, ProviderGameDetails>();
  try {
    provider = await loadProviderDetails([...gamesByMedia.values()]);
  } catch {
    console.error("Failed to load provider details for a character page");
  }

  const appearances: CharacterPageAppearance[] = [...gamesByMedia.entries()].map(
    ([mediaId, game]) => {
      const details = provider.get(game.contentId);
      return {
        mediaId,
        contentType: "video_game" as const,
        contentId: game.contentId,
        title: details?.title ?? null,
        roles: game.roles.map((role) => ({
          id: role.id,
          name: role.name,
          igdbCharacterId: role.igdb_character_id,
          image:
            role.igdb_character_id === null
              ? null
              : (details?.images.get(role.igdb_character_id) ?? null),
          credits: creditsByRole.get(role.id) ?? [],
        })),
      };
    },
  );
  appearances.sort(
    (left, right) =>
      (left.title ?? "￿").localeCompare(right.title ?? "￿") || left.contentId - right.contentId,
  );

  return {
    id: character.id,
    name: resolveCharacterName(character, locale),
    defaultName: character.name,
    localizedNames: parseCharacterLabels(character.localized_names),
    updatedAt: character.updated_at,
    image:
      appearances.flatMap((appearance) => appearance.roles).find((role) => role.image !== null)
        ?.image ?? null,
    appearances,
  };
}
