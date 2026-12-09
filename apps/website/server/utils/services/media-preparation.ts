import {
  resolveMediaImage,
  isDubbingLanguage,
  displayDubbingLanguage,
  type DubbingLanguage,
} from "@app/shared-logic";
import { z } from "zod";
import { getErrorMessage } from "../error-message";
import {
  createMediaResponseError,
  fetchMediaRequest,
  isRetryableMediaRequestError,
} from "../retryable-request";
import { applyWikipediaCredits, type WikipediaCredit } from "./voice-actor";
import { useWikipediaCache, useIgdbClient } from "../index";
import type { SimpleCache } from "../cache";
import { LlmQuotaError, llmGenerateObject } from "../llm";
import { normalizeString, sanitizeExtractedCredit } from "../normalize";
import {
  selectDubbingCandidateSections,
  sitelinkKey,
  type DubbingSectionCandidate,
} from "../cache/wikipedia";
import { getValidatedExtractionSections } from "./wiki-extraction-sections";
import {
  buildWikipediaExtractionBatches,
  deduplicateWikipediaCredits,
  type WikipediaExtractionSection,
} from "./wiki-extraction-batching";

const TMDB_API_BASE = "https://api.themoviedb.org/3";

interface TmdbMediaDetails {
  title?: string | null;
  name?: string | null;
  adult?: boolean | null;
  poster_path?: string | null;
  external_ids?: { wikidata_id?: string | null } | null;
}

interface TmdbCastMember {
  id: number;
  name?: string;
  original_name?: string;
  character?: string;
  cast_id?: number;
  credit_id?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTmdbMediaDetails(value: unknown): value is TmdbMediaDetails {
  if (!isRecord(value)) return false;
  const externalIds = value.external_ids;
  return (
    (value.title === undefined || value.title === null || typeof value.title === "string") &&
    (value.name === undefined || value.name === null || typeof value.name === "string") &&
    (value.adult === undefined || value.adult === null || typeof value.adult === "boolean") &&
    (value.poster_path === undefined ||
      value.poster_path === null ||
      typeof value.poster_path === "string") &&
    (externalIds === undefined ||
      externalIds === null ||
      (isRecord(externalIds) &&
        (externalIds.wikidata_id === undefined ||
          externalIds.wikidata_id === null ||
          typeof externalIds.wikidata_id === "string")))
  );
}

function isTmdbCastMember(value: unknown): value is TmdbCastMember {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    Number.isSafeInteger(value.id) &&
    value.id > 0 &&
    (value.name === undefined || typeof value.name === "string") &&
    (value.original_name === undefined || typeof value.original_name === "string") &&
    (value.character === undefined || typeof value.character === "string") &&
    (value.cast_id === undefined || typeof value.cast_id === "number") &&
    (value.credit_id === undefined || typeof value.credit_id === "string")
  );
}

function requireWikipediaSections(response: {
  parse?: {
    tocdata?: { sections?: Array<{ index: number; line: string }> };
    sections?: Array<{ index: number; line: string }>;
  };
}): Array<{ index: number; line: string }> {
  const sections = response.parse?.tocdata?.sections ?? response.parse?.sections;
  if (!Array.isArray(sections)) {
    throw new Error("Wikipedia returned an invalid section list response");
  }
  return sections;
}

/** Map a Wikipedia language code to a TMDB ISO 639-1 (-3166) code. */
function tmdbLang(lang: string): string {
  if (lang === "simple") return "en";
  if (lang.includes("-")) {
    const parts = lang.split("-");
    const region = parts[1];
    return region ? `${parts[0]}-${region.toUpperCase()}` : (parts[0] ?? lang);
  }
  return lang;
}

/** Fetch a movie/tv's credits for a given TMDB language (Latin fallback). */
async function fetchTmdbCredits(
  tmdbType: string,
  tmdbId: number,
  lang: string,
): Promise<TmdbCastMember[]> {
  const config = useRuntimeConfig();
  const url = `${TMDB_API_BASE}/${tmdbType}/${tmdbId}/credits?language=${encodeURIComponent(
    tmdbLang(lang),
  )}`;
  const res = await fetchMediaRequest(url, {
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.tmdbApiKey}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw createMediaResponseError("TMDB", res);
  const data: unknown = await res.json();
  return isRecord(data) && Array.isArray(data.cast) ? data.cast.filter(isTmdbCastMember) : [];
}

const dubbingExtractionSchema = z.object({
  items: z.array(
    z.object({
      actor: z.string(),
      voiceActorName: z.string(),
      voiceActorFirstname: z.string(),
      performance: z.string().nullable(),
    }),
  ),
});

const dubbingExtractionSystemInstruction = `You are an expert at extracting dubbing data from Wikipedia pages. Extract the dubbing (distribution) data from the provided wikitext.

Output one credit per explicitly named role and dubbing performer. When the source clearly attributes
two separate roles to the same person, output each separately. If a valid dubbing performer is named
but no character is given, still output one item with performance: null. Keep descriptive or ambiguous phrases
(e.g. a character portraying another character) together as the source gives them. Output fields:
- actor: the person who originally played the role. Return an empty string when the source does not identify that person for this role. A dubbing performer from another region is never the original actor.
- voiceActorName: the localized/new voice actor's family/surname (e.g. "唐沢" for 唐沢寿明)
- voiceActorFirstname: the localized/new voice actor's given name (e.g. "寿明" for 唐沢寿明)
- performance: the character name (or null if not found)

Only report what the page states. Never guess, translate or invent a value.
- voiceActorName / voiceActorFirstname must be the real name of a person, taken from the voice actor column. Never put a character, a role, a note such as "voix" or "(uncredited)", the original actor, or a cell split in the wrong place there.
- Omit the whole row when the voice actor is not named: a placeholder such as "N/A", "?", "null", "unknown", "inconnu", "不明", a dash, an empty cell, or "uncredited".
- For performance, return the character exactly as written. When the page gives no character or a placeholder such as "unknown", "inconnu" or "uncredited", return null instead; never write "Unknown" or similar.
- Names must be plain text: write é, not &eacute; or &#233;. Keep original spelling exactly, preserving accents/diacritics and hyphens/dashes.

The input may contain multiple explicitly labeled Wikipedia sections. Treat each label as a source boundary: preserve each section's character/actor relationships, do not merge similar rows from different sections, and extract only the requested target dubbing region.

If no dubbing or voice-actor data exists in the provided sections, return { items: [] }.`;

async function extractWikipediaBatches(options: {
  sections: WikipediaExtractionSection[];
  mediaTitle: string;
  wikipediaLanguage: string;
  dubbingLanguage: DubbingLanguage;
  renewQueueLease?: () => Promise<void>;
}) {
  const batches = buildWikipediaExtractionBatches(
    options.sections.filter((section) => section.wikitext.trim().length > 0),
  );
  const items: z.infer<typeof dubbingExtractionSchema>["items"] = [];
  let llmModel: string | undefined;
  let llmQuota: string | undefined;
  for (const [index, batch] of batches.entries()) {
    if (index > 0) await options.renewQueueLease?.();
    const llmResult = await llmGenerateObject(
      `Media: ${options.mediaTitle}\nWikipedia edition: ${options.wikipediaLanguage}\nValidated section content:\n${batch.prompt}`,
      dubbingExtractionSchema,
      {
        systemInstruction: `${dubbingExtractionSystemInstruction}\n\nThe requested target dubbing region is ${options.dubbingLanguage} (${displayDubbingLanguage(options.dubbingLanguage, "en")}). Extract only credits for this target. Exclude other regional versions and original-language casting. The Wikipedia edition is a source identifier, never evidence of the dubbing market.`,
        temperature: 0,
      },
    );
    llmModel = llmResult.model;
    llmQuota = llmResult.quota ?? llmQuota;
    items.push(...(llmResult.data?.items ?? []));
  }
  return { items, llmModel, llmQuota };
}

export interface CheckSectionsResult {
  ok: boolean;
  title?: string;
  wikiId?: string;
  pageId?: number;
  pageTitle?: string;
  revisionId?: number;
  sectionIndexes?: number[];
  sectionCandidates?: DubbingSectionCandidate[];
  wikipediaUrl?: string;
  isAdult?: boolean;
  error?: string;
  retryable?: boolean;
}

export interface ExtractCreditsResult {
  ok: boolean;
  changes: number;
  creditsAdded: number;
  creditsOverlapped?: number;
  creditsMismatched?: number;
  creditsPending?: number;
  title?: string;
  imageUrl?: string;
  llmModel?: string;
  llmQuota?: string;
  note?: string;
  error?: string;
  retryable?: boolean;
  quotaRetryAt?: number;
}

export interface PrepareMediaResult {
  ok: boolean;
  changes?: number;
  creditsAdded?: number;
  title?: string;
  imageUrl?: string;
  llmModel?: string;
  llmQuota?: string;
  note?: string;
  languages?: string[];
  wikipediaUrl?: string;
  error?: string;
}

export interface PrepareGameResult {
  ok: boolean;
  changes?: number;
  creditsAdded?: number;
  title?: string;
  imageUrl?: string;
  llmModel?: string;
  llmQuota?: string;
  note?: string;
  languages?: string[];
  wikipediaUrl?: string;
  error?: string;
}

// ---------------------------------------------------------------------------
// 1. Check Stage (Queue 2: wiki_check) - 0 LLM Cost, Regex TOC validation
// ---------------------------------------------------------------------------

/** Finds dubbing sections on a Wikipedia page linked to TMDB media. */
export async function checkMediaDubbingSections(options: {
  tmdbId: number;
  type: "movie" | "tv" | "season" | "episode";
  wikipediaLanguage: string;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  resolvedMetadata?: { title: string; wikiId: string; pageTitle: string };
  cache?: SimpleCache;
}): Promise<CheckSectionsResult> {
  const { tmdbId, type, wikipediaLanguage, cache } = options;
  let mediaTitle = "Unknown title";
  let wikiPageUrl: string | undefined = undefined;

  try {
    const config = useRuntimeConfig();
    const tmdbType = type === "season" || type === "episode" ? "tv" : type;

    const response = options.resolvedMetadata
      ? undefined
      : await fetchMediaRequest(
          `${TMDB_API_BASE}/${tmdbType}/${tmdbId}?append_to_response=external_ids`,
          {
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${config.tmdbApiKey}`,
              Accept: "application/json",
            },
            signal: AbortSignal.timeout(5000),
          },
        );

    if (response && !response.ok) {
      throw createMediaResponseError("TMDB", response);
    }

    let movie: TmdbMediaDetails | undefined;
    if (response) {
      const movieData: unknown = await response.json();
      if (!isTmdbMediaDetails(movieData)) throw new Error("TMDB returned invalid media details");
      movie = movieData;
    }
    mediaTitle = options.resolvedMetadata?.title || movie?.title || movie?.name || "Unknown title";

    if (movie?.adult === true) {
      return { ok: true, title: mediaTitle, isAdult: true };
    }

    const wikiId = options.resolvedMetadata?.wikiId || movie?.external_ids?.wikidata_id;
    if (!wikiId) {
      throw new Error("Could not find wikidata_id associated with this TMDB ID");
    }

    const wikipediaCache = useWikipediaCache(cache);
    const entityData = options.resolvedMetadata
      ? undefined
      : await wikipediaCache.getAllSitelinksEntity(wikiId);
    const sitelinks = entityData?.entities[wikiId]?.sitelinks;

    const pageTitle =
      options.resolvedMetadata?.pageTitle || sitelinks?.[sitelinkKey(wikipediaLanguage)]?.title;
    if (!pageTitle) {
      const wikidataUrl = `https://www.wikidata.org/wiki/${wikiId}`;
      throw new Error(
        `No "${wikipediaLanguage}" Wikipedia sitelink found on Wikidata (${wikidataUrl}) for "${mediaTitle}".`,
      );
    }

    wikiPageUrl = `https://${wikipediaLanguage}.wikipedia.org/wiki/${encodeURIComponent(pageTitle.replace(/ /g, "_"))}`;

    const wikipediaPage = await wikipediaCache.getWikipediaPageInfo(pageTitle, wikipediaLanguage);

    const pages = wikipediaPage?.query?.pages || {};
    const firstPage = Object.keys(pages)[0];
    const pageId = firstPage ? pages[firstPage]?.pageid : undefined;

    if (!pageId) {
      throw new Error(`Failed to resolve Wikipedia page ID for "${pageTitle}" (${wikiPageUrl}).`);
    }

    const wikipediaPageSections = await wikipediaCache.getPageSections(pageId, wikipediaLanguage);

    const sections = requireWikipediaSections(wikipediaPageSections);
    const revisionId = wikipediaPageSections.parse?.revid;
    if (!revisionId) throw new Error("Wikipedia did not return a revision ID for the section list");

    const sectionCandidates = await selectDubbingCandidateSections(sections);
    const matchedSectionIndexes = sectionCandidates.map((candidate) => candidate.index);

    return {
      ok: true,
      title: mediaTitle,
      wikiId,
      pageId,
      pageTitle,
      revisionId,
      sectionIndexes: matchedSectionIndexes,
      sectionCandidates,
      wikipediaUrl: wikiPageUrl,
    };
  } catch (error) {
    const errorMsg = getErrorMessage(error);
    return {
      ok: false,
      title: mediaTitle,
      wikipediaUrl: wikiPageUrl,
      error: errorMsg,
      retryable: isRetryableMediaRequestError(error),
    };
  }
}

/** Finds dubbing sections on a Wikipedia page linked to an IGDB game. */
export async function checkGameDubbingSections(options: {
  igdbId: number;
  wikipediaLanguage: string;
  resolvedMetadata?: { title: string; wikiId: string; pageTitle: string };
  cache?: SimpleCache;
}): Promise<CheckSectionsResult> {
  const { igdbId, wikipediaLanguage, cache } = options;
  let gameTitle = "Unknown title";
  let wikiPageUrl: string | undefined = undefined;

  try {
    const igdbClient = useIgdbClient(cache);
    const game = options.resolvedMetadata ? undefined : await igdbClient.getGame(igdbId);

    if (!game && !options.resolvedMetadata) {
      throw new Error(`IGDB game ${igdbId} not found`);
    }

    gameTitle = options.resolvedMetadata?.title || game?.name || "Unknown title";

    const wikipediaCache = useWikipediaCache(cache);
    const searchData = options.resolvedMetadata
      ? undefined
      : await wikipediaCache.searchWikidataEntities(gameTitle, "en");

    if (!options.resolvedMetadata && (!searchData?.search || searchData.search.length === 0)) {
      throw new Error(
        `No Wikidata entry found for video game "${gameTitle}" — skipping Wikipedia extraction.`,
      );
    }

    const bestMatch = options.resolvedMetadata ? undefined : searchData?.search[0];
    if (!bestMatch && !options.resolvedMetadata) {
      throw new Error(`No Wikidata entry found for video game "${gameTitle}".`);
    }
    const wikiId = options.resolvedMetadata?.wikiId || bestMatch?.id;
    if (!wikiId) throw new Error(`No Wikidata entry found for video game "${gameTitle}".`);
    const entityData = options.resolvedMetadata
      ? undefined
      : await wikipediaCache.getAllSitelinksEntity(wikiId);
    const sitelinks = entityData?.entities[wikiId]?.sitelinks;

    const pageTitle =
      options.resolvedMetadata?.pageTitle || sitelinks?.[sitelinkKey(wikipediaLanguage)]?.title;
    if (!pageTitle) {
      const wikidataUrl = `https://www.wikidata.org/wiki/${wikiId}`;
      throw new Error(
        `No "${wikipediaLanguage}" Wikipedia sitelink found on Wikidata (${wikidataUrl}) for "${gameTitle}".`,
      );
    }

    wikiPageUrl = `https://${wikipediaLanguage}.wikipedia.org/wiki/${encodeURIComponent(pageTitle.replace(/ /g, "_"))}`;

    const wikipediaPage = await wikipediaCache.getWikipediaPageInfo(pageTitle, wikipediaLanguage);

    const pages = wikipediaPage?.query?.pages || {};
    const firstPage = Object.keys(pages)[0];
    const pageId = firstPage ? pages[firstPage]?.pageid : undefined;

    if (!pageId) {
      throw new Error(`Failed to resolve Wikipedia page ID for "${pageTitle}" (${wikiPageUrl}).`);
    }

    const wikipediaPageSections = await wikipediaCache.getPageSections(pageId, wikipediaLanguage);

    const sections = requireWikipediaSections(wikipediaPageSections);
    const revisionId = wikipediaPageSections.parse?.revid;
    if (!revisionId) throw new Error("Wikipedia did not return a revision ID for the section list");

    const sectionCandidates = await selectDubbingCandidateSections(sections);
    const matchedSectionIndexes = sectionCandidates.map((candidate) => candidate.index);

    return {
      ok: true,
      title: gameTitle,
      wikiId,
      pageId,
      pageTitle,
      revisionId,
      sectionIndexes: matchedSectionIndexes,
      sectionCandidates,
      wikipediaUrl: wikiPageUrl,
    };
  } catch (error) {
    const errorMsg = getErrorMessage(error);
    return {
      ok: false,
      title: gameTitle,
      wikipediaUrl: wikiPageUrl,
      error: errorMsg,
      retryable: isRetryableMediaRequestError(error),
    };
  }
}

// ---------------------------------------------------------------------------
// 2. Extract Stage (Queue 3: wiki_extract) - LLM credit parsing
// ---------------------------------------------------------------------------

/** Extracts credits from selected Wikipedia sections for a TMDB media item. */
export async function extractMediaDubbingCredits(options: {
  tmdbId: number;
  type: "movie" | "tv" | "season" | "episode";
  wikipediaLanguage: string;
  dubbingLanguage?: DubbingLanguage;
  pageId: number;
  sectionIndexes: number[];
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  scanMetadata?: {
    title?: string;
    wikiId?: string;
    pageTitle?: string;
    revisionId?: number;
    sectionHeadings?: string[];
    posterPath?: string;
  };
  cache?: SimpleCache;
  renewQueueLease?: () => Promise<void>;
}): Promise<ExtractCreditsResult> {
  const { tmdbId, type, wikipediaLanguage, pageId, sectionIndexes, cache } = options;
  let mediaTitle = "Unknown title";
  let imageUrl: string | undefined = undefined;

  const dubbingLanguage = options.dubbingLanguage;
  if (!isDubbingLanguage(dubbingLanguage)) {
    return {
      ok: false,
      changes: 0,
      creditsAdded: 0,
      error: "Regional dubbing language is required for extraction",
    };
  }

  try {
    const config = useRuntimeConfig();
    const tmdbType = type === "season" || type === "episode" ? "tv" : type;

    const response = options.scanMetadata?.title
      ? undefined
      : await fetchMediaRequest(
          `${TMDB_API_BASE}/${tmdbType}/${tmdbId}?append_to_response=credits`,
          {
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${config.tmdbApiKey}`,
              Accept: "application/json",
            },
            signal: AbortSignal.timeout(5000),
          },
        );

    if (response) {
      if (!response.ok) throw createMediaResponseError("TMDB", response);
      const movieData: unknown = await response.json();
      if (!isTmdbMediaDetails(movieData)) throw new Error("TMDB returned invalid media details");
      mediaTitle = movieData.title || movieData.name || "Unknown title";
      if (movieData.poster_path) imageUrl = movieData.poster_path || undefined;
    }
    mediaTitle = options.scanMetadata?.title || mediaTitle;
    if (options.scanMetadata?.posterPath) imageUrl = options.scanMetadata.posterPath || imageUrl;

    const wikipediaCache = useWikipediaCache(cache);
    const validated = await getValidatedExtractionSections({
      wikipedia: wikipediaCache,
      pageId,
      language: wikipediaLanguage,
      sectionIndexes,
      scanMetadata: options.scanMetadata,
    });
    if (!validated.ok) {
      return {
        ok: false,
        changes: 0,
        creditsAdded: 0,
        title: mediaTitle,
        imageUrl,
        error: validated.error,
      };
    }
    const llmResult = await extractWikipediaBatches({
      sections: validated.sections,
      mediaTitle,
      wikipediaLanguage,
      dubbingLanguage,
      renewQueueLease: options.renewQueueLease,
    });
    const cast = llmResult.items.length
      ? await fetchTmdbCredits(tmdbType, tmdbId, wikipediaLanguage)
      : [];
    const extractedCredits: WikipediaCredit[] = [];
    for (const entry of llmResult.items) {
      const credit = sanitizeExtractedCredit(entry);
      if (!credit) continue;

      const actor = normalizeString(entry.actor);
      const character = normalizeString(credit.performance);
      const actorMatches = actor
        ? cast.filter(
            (person) =>
              normalizeString(person.name) === actor ||
              normalizeString(person.original_name) === actor,
          )
        : [];
      const matches = character
        ? actorMatches.filter((person) => normalizeString(person.character) === character)
        : [];
      const match = matches.length === 1 ? matches[0] : undefined;
      const actorIds = new Set(actorMatches.map((person) => person.id));
      const name = match?.character?.trim();
      const castId = match?.cast_id;
      const reference =
        tmdbType === "movie"
          ? castId !== undefined && Number.isSafeInteger(castId) && castId > 0
            ? String(castId)
            : null
          : match?.credit_id && /^[0-9a-f]{24}$/.test(match.credit_id)
            ? match.credit_id
            : null;
      extractedCredits.push({
        firstname: credit.firstname,
        lastname: credit.lastname,
        originalActor: entry.actor,
        sourceCharacterName: entry.performance,
        sourceRoleName: credit.performance,
        actorId: match?.id ?? (actorIds.size === 1 ? (actorMatches[0]?.id ?? null) : null),
        role:
          reference && reference.length <= 150 && name && name.length <= 300
            ? { reference, name }
            : null,
      });
    }

    const persistedCredits = await applyWikipediaCredits(
      tmdbId,
      tmdbType,
      dubbingLanguage,
      { language: wikipediaLanguage, pageId, revisionId: validated.revisionId },
      deduplicateWikipediaCredits(extractedCredits),
    );

    return {
      ok: true,
      changes: persistedCredits.newVoiceActors,
      creditsAdded: persistedCredits.creditsAdded,
      creditsOverlapped: persistedCredits.creditsOverlapped,
      creditsPending: persistedCredits.creditsPending,
      title: mediaTitle,
      imageUrl,
      llmModel: llmResult.llmModel,
      llmQuota: llmResult.llmQuota,
      note:
        persistedCredits.creditsPending > 0
          ? `${persistedCredits.creditsPending} credits need character or voice actor review.`
          : persistedCredits.creditsAdded === 0 && persistedCredits.creditsOverlapped === 0
            ? `No dubbing entries matched (LLM: ${llmResult.llmModel || "unknown"}). Check if Wikipedia has dubbing tables for ${wikipediaLanguage}.`
            : undefined,
    };
  } catch (error) {
    const errorMsg = getErrorMessage(error);
    console.error(`[media-preparation:pipe3] extractMedia failed:`, errorMsg, error);
    return {
      ok: false,
      changes: 0,
      creditsAdded: 0,
      title: mediaTitle,
      imageUrl,
      error: errorMsg,
      quotaRetryAt: error instanceof LlmQuotaError ? error.retryAt : undefined,
      retryable:
        isRetryableMediaRequestError(error) ||
        (error instanceof Error && error.name === "RetryableQueueItemError"),
    };
  }
}

/** Extracts credits from selected Wikipedia sections for an IGDB game. */
export async function extractGameDubbingCredits(options: {
  igdbId: number;
  wikipediaLanguage: string;
  dubbingLanguage?: DubbingLanguage;
  pageId: number;
  sectionIndexes: number[];
  scanMetadata?: {
    title?: string;
    wikiId?: string;
    pageTitle?: string;
    revisionId?: number;
    sectionHeadings?: string[];
    posterPath?: string;
  };
  cache?: SimpleCache;
  renewQueueLease?: () => Promise<void>;
}): Promise<ExtractCreditsResult> {
  const { igdbId, wikipediaLanguage, pageId, sectionIndexes, cache } = options;
  let gameTitle = "Unknown title";
  let imageUrl: string | undefined = undefined;

  const dubbingLanguage = options.dubbingLanguage;
  if (!isDubbingLanguage(dubbingLanguage)) {
    return {
      ok: false,
      changes: 0,
      creditsAdded: 0,
      error: "Regional dubbing language is required for extraction",
    };
  }

  try {
    const igdbClient = useIgdbClient(cache);
    const [game, characters] = await Promise.all([
      options.scanMetadata?.title ? Promise.resolve(null) : igdbClient.getGame(igdbId),
      igdbClient.getGameCharacters(igdbId),
    ]);

    if (!game && !options.scanMetadata?.title) {
      throw new Error(`IGDB game ${igdbId} not found`);
    }

    gameTitle = options.scanMetadata?.title || game?.name || "Unknown title";
    const coverImageId = options.scanMetadata?.posterPath || game?.cover?.image_id;
    if (coverImageId) {
      imageUrl = resolveMediaImage(coverImageId, { igdbSize: "cover_big" }) || undefined;
    }

    const wikipediaCache = useWikipediaCache(cache);
    const validated = await getValidatedExtractionSections({
      wikipedia: wikipediaCache,
      pageId,
      language: wikipediaLanguage,
      sectionIndexes,
      scanMetadata: options.scanMetadata,
    });
    if (!validated.ok) {
      return {
        ok: false,
        changes: 0,
        creditsAdded: 0,
        title: gameTitle,
        imageUrl,
        error: validated.error,
      };
    }
    const llmResult = await extractWikipediaBatches({
      sections: validated.sections,
      mediaTitle: gameTitle,
      wikipediaLanguage,
      dubbingLanguage,
      renewQueueLease: options.renewQueueLease,
    });
    const extractedCredits: WikipediaCredit[] = [];
    for (const entry of llmResult.items) {
      const credit = sanitizeExtractedCredit(entry);
      if (!credit) continue;

      const character = normalizeString(credit.performance);
      const matches = character
        ? characters.filter((candidate) => normalizeString(candidate.name) === character)
        : [];
      const match = matches.length === 1 ? matches[0] : undefined;
      const name = match?.name?.trim();
      extractedCredits.push({
        firstname: credit.firstname,
        lastname: credit.lastname,
        originalActor: entry.actor,
        sourceCharacterName: entry.performance,
        sourceRoleName: credit.performance,
        actorId: null,
        // Older imports used a synthetic actor ID when the original performer
        // text did not match an IGDB character. Keep it for duplicate detection.
        legacyActorId:
          Math.abs(
            entry.actor
              .split("")
              .reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) | 0, 0),
          ) + 8_000_000_000,
        role:
          match && Number.isSafeInteger(match.id) && match.id > 0 && name && name.length <= 300
            ? { reference: String(match.id), name }
            : null,
      });
    }

    const persistedCredits = await applyWikipediaCredits(
      igdbId,
      "video_game",
      dubbingLanguage,
      { language: wikipediaLanguage, pageId, revisionId: validated.revisionId },
      deduplicateWikipediaCredits(extractedCredits),
    );

    return {
      ok: true,
      changes: persistedCredits.newVoiceActors,
      creditsAdded: persistedCredits.creditsAdded,
      creditsOverlapped: persistedCredits.creditsOverlapped,
      creditsPending: persistedCredits.creditsPending,
      title: gameTitle,
      imageUrl,
      llmModel: llmResult.llmModel,
      llmQuota: llmResult.llmQuota,
      note:
        persistedCredits.creditsPending > 0
          ? `${persistedCredits.creditsPending} credits need character or voice actor review.`
          : persistedCredits.creditsAdded === 0 && persistedCredits.creditsOverlapped === 0
            ? `No dubbing entries matched (LLM: ${llmResult.llmModel || "unknown"}). Check if Wikipedia has dubbing tables for ${wikipediaLanguage}.`
            : undefined,
    };
  } catch (error) {
    const errorMsg = getErrorMessage(error);
    console.error(`[media-preparation:pipe3] extractGame failed:`, errorMsg, error);
    return {
      ok: false,
      changes: 0,
      creditsAdded: 0,
      title: gameTitle,
      imageUrl,
      error: errorMsg,
      quotaRetryAt: error instanceof LlmQuotaError ? error.retryAt : undefined,
      retryable:
        isRetryableMediaRequestError(error) ||
        (error instanceof Error && error.name === "RetryableQueueItemError"),
    };
  }
}

// ---------------------------------------------------------------------------
// High-Level Full Preparation Wrappers (for manual / instant UI execution)
// ---------------------------------------------------------------------------

export async function prepareMedia(options: {
  tmdbId: number;
  type: "movie" | "tv" | "season" | "episode";
  seasonNumber: number | null;
  episodeNumber: number | null;
  wikipediaLanguage: string;
  dubbingLanguage: DubbingLanguage;
}): Promise<PrepareMediaResult> {
  const { tmdbId, type, wikipediaLanguage, dubbingLanguage } = options;
  if (!wikipediaLanguage) {
    throw new Error("Direct prepareMedia requires a Wikipedia source language.");
  }

  if (!isDubbingLanguage(dubbingLanguage)) {
    throw new Error("Regional dubbing language is required for extraction");
  }

  const check = await checkMediaDubbingSections({
    tmdbId,
    type,
    wikipediaLanguage,
    seasonNumber: options.seasonNumber,
    episodeNumber: options.episodeNumber,
  });

  if (!check.ok) {
    return {
      ok: false,
      title: check.title,
      wikipediaUrl: check.wikipediaUrl,
      error: check.error,
    };
  }

  if (check.isAdult) {
    return { ok: true, title: check.title, changes: 0, creditsAdded: 0 };
  }

  const extract = await extractMediaDubbingCredits({
    tmdbId,
    type,
    wikipediaLanguage,
    dubbingLanguage,
    pageId: check.pageId!,
    sectionIndexes: check.sectionIndexes!,
    seasonNumber: options.seasonNumber,
    episodeNumber: options.episodeNumber,
  });

  return {
    ok: extract.ok,
    changes: extract.changes,
    creditsAdded: extract.creditsAdded,
    title: extract.title || check.title,
    imageUrl: extract.imageUrl,
    llmModel: extract.llmModel,
    llmQuota: extract.llmQuota,
    note: extract.note,
    wikipediaUrl: check.wikipediaUrl,
    languages: [wikipediaLanguage],
    error: extract.error,
  };
}

export async function prepareGame(options: {
  igdbId: number;
  wikipediaLanguage: string;
  dubbingLanguage: DubbingLanguage;
}): Promise<PrepareGameResult> {
  const { igdbId, wikipediaLanguage, dubbingLanguage } = options;
  if (!wikipediaLanguage) {
    throw new Error("Direct prepareGame requires a Wikipedia source language.");
  }

  if (!isDubbingLanguage(dubbingLanguage)) {
    throw new Error("Regional dubbing language is required for extraction");
  }

  const check = await checkGameDubbingSections({
    igdbId,
    wikipediaLanguage,
  });
  if (!check.ok) {
    return {
      ok: false,
      title: check.title,
      wikipediaUrl: check.wikipediaUrl,
      error: check.error,
    };
  }

  const extract = await extractGameDubbingCredits({
    igdbId,
    wikipediaLanguage,
    dubbingLanguage,
    pageId: check.pageId!,
    sectionIndexes: check.sectionIndexes!,
  });

  return {
    ok: extract.ok,
    changes: extract.changes,
    creditsAdded: extract.creditsAdded,
    title: extract.title || check.title,
    imageUrl: extract.imageUrl,
    llmModel: extract.llmModel,
    llmQuota: extract.llmQuota,
    note: extract.note,
    wikipediaUrl: check.wikipediaUrl,
    languages: [wikipediaLanguage],
    error: extract.error,
  };
}
