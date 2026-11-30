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
  // 22007 / 22008: a timestamp that is malformed or does not exist (for example February 30).
  if (["22023", "23503", "22P02", "22003", "22007", "22008"].includes(error.code)) {
    throw gameCharacterError(422, `${action} is invalid`);
  }
  console.error("Controlled character identity write failed", { action, code: error.code });
  throw gameCharacterError(500, `${action} failed; no changes were saved`);
}

export interface CharacterSearchHit {
  id: string;
  /** The label for the requested locale, else the default name. */
  name: string;
  defaultName: string;
  roleCount: number;
}

/** PostgREST `or` filters matching the text in the default name or the label of the locale. */
export function characterSearchFilters(text: string, locale: string | undefined): string[] {
  // Match the text literally: escape the LIKE wildcards (`\`, `%`, `_`), then quote the value for PostgREST,
  // where a double-quoted value may contain `,` `(` `)` `:` and only `\` and `"` need another backslash.
  const likeLiteral = text.replace(/[\\%_]/g, "\\$&");
  const pattern = `"*${likeLiteral.replace(/[\\"]/g, "\\$&")}*"`;

  const filters = [`name.ilike.${pattern}`];
  if (locale) {
    filters.push(`localized_names->>${locale}.ilike.${pattern}`);
    const language = locale.split("-")[0];
    if (language && language !== locale) {
      filters.push(`localized_names->>${language}.ilike.${pattern}`);
    }
  }
  return filters;
}

/** Characters whose default name or label in the locale contains the text, alphabetical, at most `limit`. */
export async function findCharacters(
  supabase: ReturnType<typeof useSupabaseAdmin>,
  text: string,
  locale: string | undefined,
  limit: number,
): Promise<CharacterSearchHit[]> {
  const { data, error } = await supabase
    .from("characters")
    .select("id, name, localized_names, roles:game_characters(count)")
    .or(characterSearchFilters(text, locale).join(","))
    .order("name")
    .limit(limit);
  if (error) throw new Error("Characters could not be searched");
  return data.map((character) => ({
    id: character.id,
    name: resolveCharacterName(character, locale),
    defaultName: character.name,
    roleCount: character.roles[0]?.count ?? 0,
  }));
}

export interface CharacterPageCredit {
  id: number;
  language: string | null;
  studio: { id: number; name: string | null; logoUrl: string | null } | null;
  voiceActor: {
    id: number;
    firstname: string | null;
    lastname: string | null;
    profilePicture: string | null;
  } | null;
  performance: string | null;
  note: string | null;
  reviewedStatus: string | null;
}

export interface CharacterPageRole {
  id: string;
  name: string;
  igdbCharacterId: number | null;
  wikidataQid: string | null;
  image: string | null;
  /** IGDB's public page for the character, when the role is matched to an IGDB character. */
  igdbUrl: string | null;
  description: string | null;
  species: string | null;
  credits: CharacterPageCredit[];
}

/** Optional IGDB details of a game: DubbingBase never needs them to list an appearance. */
export interface CharacterPageGame {
  slug: string | null;
  /** IGDB image ids; the page picks the rendition. */
  cover: string | null;
  backdrop: string | null;
  releaseYear: number | null;
  platforms: string[];
}

export interface CharacterPageAppearance {
  mediaId: number;
  contentType: "video_game";
  contentId: number;
  title: string | null;
  game: CharacterPageGame | null;
  roles: CharacterPageRole[];
}

export interface CharacterPage {
  id: string;
  name: string;
  defaultName: string;
  localizedNames: CharacterLabels;
  updatedAt: string;
  image: string | null;
  /** A landscape image of the first appearance that has one, for the page banner. */
  backdrop: string | null;
  description: string | null;
  species: string | null;
  appearances: CharacterPageAppearance[];
}

// Supabase returns at most this many rows per request (`max_rows`), so larger reads go page by page.
const READ_PAGE_SIZE = 1000;
// Keep the `in (...)` list of a request URL short.
const ROLE_ID_CHUNK_SIZE = 100;

/** Read every row of a query whose pages are ordered by a stable key, one bounded page at a time. */
async function readAllRows<Row>(
  readPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: Row[] | null; error: { code: string } | null }>,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += READ_PAGE_SIZE) {
    const { data, error } = await readPage(from, from + READ_PAGE_SIZE - 1);
    if (error || !data) throw new Error("A page of rows could not be read");
    rows.push(...data);
    if (data.length < READ_PAGE_SIZE) return rows;
  }
}

const CHARACTER_PAGE_CREDIT_SELECT = `id, game_character_id, performance, note,
  reviewed_status,
  voice_actor:voice_actors(id, firstname, lastname, profile_picture),
  project:dubbing_projects(id, language, studio_data:studios(id, name, logo_url))`;

interface ProviderCharacterDetails {
  image: string | null;
  url: string | null;
  description: string | null;
  species: string | null;
}

interface ProviderGameDetails {
  title: string | null;
  game: CharacterPageGame | null;
  characters: Map<number, ProviderCharacterDetails>;
}

// Only link to IGDB's own site, whatever a provider response contains.
function igdbPageUrl(value: string | undefined): string | null {
  return value?.startsWith("https://www.igdb.com/") ? value : null;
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
        const providerCharacters = new Map<number, ProviderCharacterDetails>();
        if (characters.status === "fulfilled") {
          for (const character of characters.value) {
            if (!igdbCharacterIds.includes(character.id)) continue;
            providerCharacters.set(character.id, {
              image: character.mug_shot?.image_id ?? null,
              url: igdbPageUrl(character.url),
              description: character.description?.trim() || null,
              species: character.species?.name ?? null,
            });
          }
        }
        const igdbGame = game.status === "fulfilled" ? game.value : null;
        const screenshot = igdbGame?.screenshots?.[0]?.image_id;
        const artwork = igdbGame?.artworks?.[0]?.image_id;
        details.set(contentId, {
          title: igdbGame?.name ?? null,
          game: igdbGame
            ? {
                slug: igdbGame.slug ?? null,
                cover: igdbGame.cover?.image_id ?? null,
                backdrop: screenshot ?? artwork ?? null,
                releaseYear: igdbGame.first_release_date
                  ? new Date(igdbGame.first_release_date * 1000).getUTCFullYear()
                  : null,
                platforms: igdbGame.platforms?.map((platform) => platform.name) ?? [],
              }
            : null,
          characters: providerCharacters,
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

  let roles;
  try {
    roles = await readAllRows((from, to) =>
      supabase
        .from("game_characters")
        .select(`id, name, igdb_character_id, wikidata_qid, ${MEDIA_EMBED}`)
        .eq("character_id", characterId)
        .order("name")
        .order("id")
        .range(from, to),
    );
  } catch {
    throw gameCharacterError(500, "Character appearances could not be loaded");
  }

  const roleIds = roles.map((role) => role.id);
  const works = [];
  try {
    for (let start = 0; start < roleIds.length; start += ROLE_ID_CHUNK_SIZE) {
      const chunk = roleIds.slice(start, start + ROLE_ID_CHUNK_SIZE);
      works.push(
        ...(await readAllRows((from, to) =>
          supabase
            .from("work")
            .select(CHARACTER_PAGE_CREDIT_SELECT)
            .in("game_character_id", chunk)
            .order("id")
            .range(from, to),
        )),
      );
    }
  } catch {
    throw gameCharacterError(500, "Character credits could not be loaded");
  }

  const creditsByRole = new Map<string, CharacterPageCredit[]>();
  for (const work of works) {
    if (!work.game_character_id) continue;
    const credits = creditsByRole.get(work.game_character_id) ?? [];
    credits.push({
      id: work.id,
      language: work.project?.language ?? null,
      studio: work.project?.studio_data
        ? {
            id: work.project.studio_data.id,
            name: work.project.studio_data.name,
            logoUrl: work.project.studio_data.logo_url,
          }
        : null,
      voiceActor: work.voice_actor
        ? {
            id: work.voice_actor.id,
            firstname: work.voice_actor.firstname,
            lastname: work.voice_actor.lastname,
            profilePicture: work.voice_actor.profile_picture,
          }
        : null,
      performance: work.performance,
      note: work.note,
      reviewedStatus: work.reviewed_status,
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
        game: details?.game ?? null,
        roles: game.roles.map((role) => {
          const igdbCharacter =
            role.igdb_character_id === null
              ? undefined
              : details?.characters.get(role.igdb_character_id);
          return {
            id: role.id,
            name: role.name,
            igdbCharacterId: role.igdb_character_id,
            wikidataQid: role.wikidata_qid,
            image: igdbCharacter?.image ?? null,
            igdbUrl: igdbCharacter?.url ?? null,
            description: igdbCharacter?.description ?? null,
            species: igdbCharacter?.species ?? null,
            credits: creditsByRole.get(role.id) ?? [],
          };
        }),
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
    backdrop: appearances.find((appearance) => appearance.game?.backdrop)?.game?.backdrop ?? null,
    description:
      appearances
        .flatMap((appearance) => appearance.roles)
        .find((role) => role.description !== null)?.description ?? null,
    species:
      appearances.flatMap((appearance) => appearance.roles).find((role) => role.species !== null)
        ?.species ?? null,
    appearances,
  };
}
