import { findTmdbCastEntry } from "./api-v1/movie-characters";
import { findTmdbCreditRole } from "./api-v1/show-characters";
import type { H3Event } from "h3";
import {
  MEDIA_EMBED,
  mediaRefFromEmbed,
  parseCharacterLabels,
  readProperty,
  resolveCharacterName,
  selectTvdbCharacter,
  type CharacterLabels,
} from "@app/shared-logic";
import { useIgdbClient, useTmdbClient } from ".";
import { MediaService } from "./services/media";
import { useSupabaseAdmin } from "./db/client";
import { asString } from "./narrow";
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
  signal?: AbortSignal,
): Promise<CharacterSearchHit[]> {
  const search = supabase
    .from("characters")
    .select(
      "id, name, localized_names, roles:game_characters(count), movieRoles:movie_characters(count), showRoles:show_characters(count)",
    )
    .or(characterSearchFilters(text, locale).join(","))
    .order("name")
    .limit(limit);
  if (signal) search.abortSignal(signal);
  const { data, error } = await search;
  if (error) throw new Error("Characters could not be searched");
  return data.map((character) => ({
    id: character.id,
    name: resolveCharacterName(character, locale),
    defaultName: character.name,
    roleCount:
      (character.roles[0]?.count ?? 0) +
      (character.movieRoles[0]?.count ?? 0) +
      (character.showRoles[0]?.count ?? 0),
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
  /** The role as credited in this dub (for example "Spider-Man (Andrew Garfield)"). */
  characterName: string | null;
}

export interface CharacterPageRole {
  id: string;
  name: string;
  igdbCharacterId: number | null;
  wikidataQid: string | null;
  image: string | null;
  /** IGDB's public page for the character, when the role is matched to an IGDB character. */
  igdbUrl: string | null;
  /** TVDB's character for a film or show role, and its public page. */
  tvdbCharacterId: number | null;
  tvdbUrl: string | null;
  description: string | null;
  species: string | null;
  /** Games only: the role's position in the game's cast order (1 = first); null when unranked. */
  castRank: number | null;
  /** Films and shows: the original performer TMDB lists for this role, which the credits dub. */
  originalPerformer: { id: number; name: string | null; profilePicture: string | null } | null;
  credits: CharacterPageCredit[];
}

/** Optional IGDB details of a game: DubbingBase never needs them to list an appearance. */
export interface CharacterPageGame {
  slug: string | null;
  /** IGDB image ids; the page picks the rendition. */
  cover: string | null;
  backdrop: string | null;
  releaseYear: number | null;
  /** First release date (YYYY-MM-DD), used to list appearances newest first. */
  releaseDate: string | null;
  platforms: string[];
}

/** Optional TMDB details of a film or show: DubbingBase never needs them to list an appearance. */
export interface CharacterPageMovie {
  /** TMDB image paths (such as `/abc.jpg`); the page picks the rendition. */
  poster: string | null;
  backdrop: string | null;
  releaseYear: number | null;
  /** Release (film) or first air (show) date (YYYY-MM-DD), used to list appearances newest first. */
  releaseDate: string | null;
}

export interface CharacterPageAppearance {
  mediaId: number;
  contentType: "video_game" | "movie" | "tv";
  contentId: number;
  title: string | null;
  /** Set for a game. */
  game: CharacterPageGame | null;
  /** Set for a film. */
  movie: CharacterPageMovie | null;
  /** Set for a show. */
  show: CharacterPageMovie | null;
  roles: CharacterPageRole[];
}

export interface CharacterPage {
  id: string;
  name: string;
  defaultName: string;
  localizedNames: CharacterLabels;
  updatedAt: string;
  image: string | null;
  /** A landscape image of the first game appearance that has one, for the page banner. */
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

/** The release date of an appearance (YYYY-MM-DD), whichever medium it is; null when unknown. */
function appearanceReleaseDate(appearance: CharacterPageAppearance): string | null {
  return (
    appearance.game?.releaseDate ??
    appearance.movie?.releaseDate ??
    appearance.show?.releaseDate ??
    null
  );
}

/**
 * Appearances newest first by release date; same date by title; unknown dates last. Sorts in place
 * and returns the array.
 */
export function sortCharacterAppearances(
  appearances: CharacterPageAppearance[],
): CharacterPageAppearance[] {
  return appearances.sort((left, right) => {
    const leftDate = appearanceReleaseDate(left);
    const rightDate = appearanceReleaseDate(right);
    if (leftDate !== rightDate) {
      if (leftDate === null) return 1;
      if (rightDate === null) return -1;
      return rightDate.localeCompare(leftDate);
    }
    return (
      (left.title ?? "\uffff").localeCompare(right.title ?? "\uffff") ||
      left.contentId - right.contentId
    );
  });
}

/** Roles of one appearance: ranked roles first by cast order position, then the others by name. */
export function sortCharacterRoles(roles: CharacterPageRole[]): CharacterPageRole[] {
  return roles.sort((left, right) => {
    if (left.castRank !== right.castRank) {
      if (left.castRank === null) return 1;
      if (right.castRank === null) return -1;
      return left.castRank - right.castRank;
    }
    return left.name.localeCompare(right.name) || left.id.localeCompare(right.id);
  });
}

/** TVDB's public page of a character. */
export function tvdbCharacterUrl(id: number | null): string | null {
  return id === null ? null : `https://thetvdb.com/characters/${id}`;
}

const CHARACTER_PAGE_CREDIT_SELECT = `id, game_character_id, movie_character_id, show_character_id, performance, note,
  reviewed_status, character_name,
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
  /** IGDB's count of ratings of the game: how widely played it is, used to rank portraits. */
  ratingCount: number;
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
  // At most six concurrent provider calls; more only queues and invites provider 429s.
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
                releaseDate: igdbGame.first_release_date
                  ? new Date(igdbGame.first_release_date * 1000).toISOString().slice(0, 10)
                  : null,
                platforms: igdbGame.platforms?.map((platform) => platform.name) ?? [],
              }
            : null,
          characters: providerCharacters,
          ratingCount: igdbGame?.rating_count ?? 0,
        });
        if (game.status === "rejected" || characters.status === "rejected") {
          console.error("Failed to load IGDB details for a character page", { contentId });
        }
      }),
    );
  }
  return details;
}

const TMDB_LANGUAGES: Readonly<Record<string, string>> = {
  fr: "fr-FR",
  en: "en-US",
  es: "es-ES",
  ja: "ja-JP",
};

export function tmdbLanguage(locale: string | undefined): string | undefined {
  const base = locale?.split("-")[0];
  return base === undefined ? undefined : TMDB_LANGUAGES[base];
}

interface ProviderTmdbDetails {
  title: string | null;
  details: CharacterPageMovie;
  /** TMDB's count of votes on the title: how widely seen it is, used to rank portraits. */
  votes: number;
  /** The title's TMDB cast, when it was asked for (a role references a cast entry). */
  cast: unknown;
}

/** Optional TMDB enrichment (title, poster, year) of the films or shows a character appears in. */
async function loadTmdbDetails(
  kind: "movie" | "tv",
  titles: readonly { contentId: number; withCast: boolean }[],
  locale: string | undefined,
): Promise<Map<number, ProviderTmdbDetails>> {
  const details = new Map<number, ProviderTmdbDetails>();
  const tmdb = useTmdbClient();
  const language = tmdbLanguage(locale);
  const [titleField, dateField] =
    kind === "movie" ? (["title", "release_date"] as const) : (["name", "first_air_date"] as const);
  // At most six concurrent provider calls; more only queues and invites provider 429s.
  for (let start = 0; start < titles.length; start += 6) {
    await Promise.all(
      titles.slice(start, start + 6).map(async ({ contentId, withCast }) => {
        try {
          // One request carries the title and, when a role needs it, the cast.
          const summary = withCast
            ? await tmdb.getMediaSummaryWithCast(kind, contentId, language)
            : await tmdb.fetchMediaSummary(contentId, kind, language);
          const date = asString(readProperty(summary, dateField)) ?? "";
          const year = Number.parseInt(date.slice(0, 4), 10);
          details.set(contentId, {
            title: asString(readProperty(summary, titleField)) || null,
            votes: Number(readProperty(summary, "vote_count")) || 0,
            cast: withCast
              ? readProperty(summary, kind === "tv" ? "aggregate_credits" : "credits")
              : undefined,
            details: {
              poster: asString(readProperty(summary, "poster_path")) || null,
              backdrop: asString(readProperty(summary, "backdrop_path")) || null,
              releaseYear: Number.isInteger(year) ? year : null,
              releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
            },
          });
        } catch {
          console.error("Failed to load TMDB details for a character page", { kind, contentId });
        }
      }),
    );
  }
  return details;
}

/** TVDB serves character art from its own artwork host; anything else is not trusted as an image. */
const TVDB_ARTWORK_URL = /^https:\/\/artworks\.thetvdb\.com\/\S+$/;
/** TVDB's generic profile photo of an actor: not art of the character, so never a portrait. */
const TVDB_ACTOR_PHOTO_URL = /\/actor\/\d+\/photo\//;
/** TVDB casts consulted for one portrait; games can still be reached after that. */
const TVDB_PORTRAIT_TITLES = 3;

/** A portrait source: a known IGDB image, or a film or show whose TVDB cast must be looked up. */
type PortraitCandidate =
  | { score: number; image: string }
  | {
      score: number;
      title: {
        contentType: "movie" | "tv";
        contentId: number;
        roles: readonly CharacterPageRole[];
      };
    };

/** The backdrop follows the portrait's ranking: the backdrop of the most popular title that has one. */
function chooseCharacterBackdrop(
  appearances: readonly CharacterPageAppearance[],
  scoreByMedia: ReadonlyMap<number, number>,
): string | null {
  let best: { score: number; backdrop: string } | null = null;
  for (const appearance of appearances) {
    const backdrop = (appearance.movie ?? appearance.show ?? appearance.game)?.backdrop ?? null;
    if (!backdrop) continue;
    const score = scoreByMedia.get(appearance.mediaId) ?? 0;
    if (!best || score > best.score) best = { score, backdrop };
  }
  return best?.backdrop ?? null;
}

/**
 * The portrait of a character, ranked by how widely seen or played its title is: TMDB votes for a
 * film or show, IGDB ratings for a game. Titles are tried best first, so a game that outranks every
 * film costs no provider call at all. A film or show supplies the art TVDB holds for the role,
 * matched like the media pages do (saved TVDB id, else original performer and name); TVDB's
 * generic actor photos do not count, nor do more than a few TVDB lookups. A title with no usable
 * image falls through to the next one, and provider failures only skip a candidate.
 */
async function chooseCharacterImage(
  appearances: readonly CharacterPageAppearance[],
  scoreByMedia: ReadonlyMap<number, number>,
): Promise<string | null> {
  const candidates: PortraitCandidate[] = [];
  for (const appearance of appearances) {
    const score = scoreByMedia.get(appearance.mediaId) ?? 0;
    if (appearance.contentType === "movie" || appearance.contentType === "tv") {
      candidates.push({
        score,
        title: {
          contentType: appearance.contentType,
          contentId: appearance.contentId,
          roles: appearance.roles,
        },
      });
      continue;
    }
    const image = appearance.roles.find((role) => role.image !== null)?.image;
    if (image) candidates.push({ score, image });
  }
  candidates.sort((left, right) => right.score - left.score);

  const tmdb = useTmdbClient();
  const media = new MediaService(tmdb);
  let lookups = 0;
  for (const candidate of candidates) {
    if ("image" in candidate) return candidate.image;
    if (lookups >= TVDB_PORTRAIT_TITLES) continue;
    lookups += 1;
    const { title } = candidate;
    try {
      const { characters } = await media.getCharacterProfilePictures(
        title.contentType,
        title.contentId,
        () => tmdb.getMediaDetails(title.contentType, title.contentId),
      );
      for (const role of title.roles) {
        const match = selectTvdbCharacter(
          [role.name],
          characters,
          role.tvdbCharacterId ?? undefined,
          role.originalPerformer ? { name: role.originalPerformer.name } : undefined,
        );
        if (
          match?.image &&
          TVDB_ARTWORK_URL.test(match.image) &&
          !TVDB_ACTOR_PHOTO_URL.test(match.image)
        ) {
          return match.image;
        }
      }
    } catch {
      console.error("Failed to load TVDB character art for a character page", {
        contentType: title.contentType,
        contentId: title.contentId,
      });
    }
  }
  return null;
}

/** The TMDB profile picture path of a person in a cast list, when the list carries one. */
function castProfilePath(credits: unknown, personId: number): string | null {
  const cast = readProperty(credits, "cast");
  if (!Array.isArray(cast)) return null;
  const entry: unknown = cast.find((candidate) => readProperty(candidate, "id") === personId);
  return asString(readProperty(entry, "profile_path")) || null;
}

function originalPerformer(
  role: { tmdb_cast_id?: number | null; tmdb_credit_id?: string | null },
  credits: unknown,
): CharacterPageRole["originalPerformer"] {
  if (credits === undefined) return null;
  const entry =
    role.tmdb_cast_id != null
      ? findTmdbCastEntry(credits, role.tmdb_cast_id)
      : role.tmdb_credit_id != null
        ? findTmdbCreditRole(credits, role.tmdb_credit_id)
        : null;
  return entry
    ? {
        id: entry.personId,
        name: entry.personName || null,
        profilePicture: castProfilePath(credits, entry.personId),
      }
    : null;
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
        .select(
          `id, name, igdb_character_id, wikidata_qid, cast_order:game_cast_order_entries(position), ${MEDIA_EMBED}`,
        )
        .eq("character_id", characterId)
        .order("name")
        .order("id")
        .range(from, to),
    );
  } catch {
    throw gameCharacterError(500, "Character appearances could not be loaded");
  }

  let movieRoles;
  try {
    movieRoles = await readAllRows((from, to) =>
      supabase
        .from("movie_characters")
        .select(`id, name, wikidata_qid, tvdb_character_id, tmdb_cast_id, ${MEDIA_EMBED}`)
        .eq("character_id", characterId)
        .order("name")
        .order("id")
        .range(from, to),
    );
  } catch {
    throw gameCharacterError(500, "Character appearances could not be loaded");
  }

  let showRoles;
  try {
    showRoles = await readAllRows((from, to) =>
      supabase
        .from("show_characters")
        .select(`id, name, wikidata_qid, tvdb_character_id, tmdb_credit_id, ${MEDIA_EMBED}`)
        .eq("character_id", characterId)
        .order("name")
        .order("id")
        .range(from, to),
    );
  } catch {
    throw gameCharacterError(500, "Character appearances could not be loaded");
  }

  const works = [];
  try {
    for (const [column, ids] of [
      ["game_character_id", roles.map((role) => role.id)],
      ["movie_character_id", movieRoles.map((role) => role.id)],
      ["show_character_id", showRoles.map((role) => role.id)],
    ] as const) {
      for (let start = 0; start < ids.length; start += ROLE_ID_CHUNK_SIZE) {
        const chunk = ids.slice(start, start + ROLE_ID_CHUNK_SIZE);
        works.push(
          ...(await readAllRows((from, to) =>
            supabase
              .from("work")
              .select(CHARACTER_PAGE_CREDIT_SELECT)
              .in(column, chunk)
              .order("id")
              .range(from, to),
          )),
        );
      }
    }
  } catch {
    throw gameCharacterError(500, "Character credits could not be loaded");
  }

  const creditsByRole = new Map<string, CharacterPageCredit[]>();
  for (const work of works) {
    const roleId = work.game_character_id ?? work.movie_character_id ?? work.show_character_id;
    if (!roleId) continue;
    const credits = creditsByRole.get(roleId) ?? [];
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
      characterName: work.character_name,
    });
    creditsByRole.set(roleId, credits);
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

  // Films and shows are listed the same way: their roles by title, with optional TMDB details.
  const scoreByMedia = new Map<number, number>();
  async function tmdbAppearances(
    kind: "movie" | "tv",
    tmdbRoles: readonly {
      id: string;
      name: string;
      wikidata_qid: string | null;
      tvdb_character_id: number | null;
      tmdb_cast_id?: number | null;
      tmdb_credit_id?: string | null;
      media: Parameters<typeof mediaRefFromEmbed>[0];
    }[],
  ): Promise<CharacterPageAppearance[]> {
    const titles = new Map<number, { contentId: number; roles: typeof tmdbRoles }>();
    for (const role of tmdbRoles) {
      const ref = mediaRefFromEmbed(role.media);
      if (!ref || ref.contentType !== kind) continue;
      const title = titles.get(ref.mediaId) ?? { contentId: ref.contentId, roles: [] };
      title.roles = [...title.roles, role];
      titles.set(ref.mediaId, title);
    }
    const provider = await loadTmdbDetails(
      kind,
      [...titles.values()].map((title) => ({
        contentId: title.contentId,
        withCast: title.roles.some(
          (role) => role.tmdb_cast_id != null || role.tmdb_credit_id != null,
        ),
      })),
      locale,
    ).catch(() => {
      console.error("Failed to load TMDB details for a character page", { kind });
      return new Map<number, ProviderTmdbDetails>();
    });
    return [...titles.entries()].map(([mediaId, title]) => {
      const details = provider.get(title.contentId);
      scoreByMedia.set(mediaId, details?.votes ?? 0);
      const castList = details?.cast;
      return {
        mediaId,
        contentType: kind,
        contentId: title.contentId,
        title: details?.title ?? null,
        game: null,
        movie: kind === "movie" ? (details?.details ?? null) : null,
        show: kind === "tv" ? (details?.details ?? null) : null,
        roles: title.roles.map((role) => ({
          id: role.id,
          name: role.name,
          igdbCharacterId: null,
          wikidataQid: role.wikidata_qid,
          image: null,
          igdbUrl: null,
          tvdbCharacterId: role.tvdb_character_id,
          tvdbUrl: tvdbCharacterUrl(role.tvdb_character_id),
          description: null,
          species: null,
          castRank: null,
          originalPerformer: originalPerformer(role, castList),
          credits: creditsByRole.get(role.id) ?? [],
        })),
      };
    });
  }
  const [movieAppearances, showAppearances] = await Promise.all([
    tmdbAppearances("movie", movieRoles),
    tmdbAppearances("tv", showRoles),
  ]);

  const appearances: CharacterPageAppearance[] = [...gamesByMedia.entries()].map(
    ([mediaId, game]) => {
      const details = provider.get(game.contentId);
      scoreByMedia.set(mediaId, details?.ratingCount ?? 0);
      return {
        mediaId,
        contentType: "video_game" as const,
        contentId: game.contentId,
        title: details?.title ?? null,
        game: details?.game ?? null,
        movie: null,
        show: null,
        roles: sortCharacterRoles(
          game.roles.map((role) => {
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
              tvdbCharacterId: null,
              tvdbUrl: null,
              description: igdbCharacter?.description ?? null,
              species: igdbCharacter?.species ?? null,
              castRank: role.cast_order?.position ?? null,
              originalPerformer: null,
              credits: creditsByRole.get(role.id) ?? [],
            };
          }),
        ),
      };
    },
  );
  appearances.push(...movieAppearances, ...showAppearances);
  sortCharacterAppearances(appearances);

  return {
    id: character.id,
    name: resolveCharacterName(character, locale),
    defaultName: character.name,
    localizedNames: parseCharacterLabels(character.localized_names),
    updatedAt: character.updated_at,
    image: await chooseCharacterImage(appearances, scoreByMedia),
    backdrop: chooseCharacterBackdrop(appearances, scoreByMedia),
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
