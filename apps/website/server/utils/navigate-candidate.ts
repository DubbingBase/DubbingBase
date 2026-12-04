import { readPath, readProperty } from "@app/shared-logic";
import { extractAvailableLanguages, type WikipediaCache } from "./cache/wikipedia";

/** What the scan needs to skip its own lookups: the Wikidata item and how to show the title. */
export type NavigateCandidate = {
  wikiId: string;
  title: string;
  /** TMDB poster path for a movie or show, IGDB cover image id for a game. */
  posterPath?: string;
};

/** The Wikidata lookups the check needs. */
export type WikidataLookup = Pick<
  WikipediaCache,
  "findWikidataIdByStatement" | "getAllSitelinksEntity"
>;

type CandidateMediaType = "movie" | "tv" | "video_game";

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

/**
 * The Wikidata item of a game, or null. IGDB's id is stored on the item as property P5794, so the
 * game is found by that id and cannot be mistaken for a namesake ("Control", "Inside", "Fez"). A
 * game without that statement is not queued: guessing from its name could scan the wrong page.
 */
async function findGameWikiId(media: unknown, wiki: WikidataLookup): Promise<string | null> {
  const slug = nonEmptyString(readProperty(media, "slug"));
  return slug ? wiki.findWikidataIdByStatement("P5794", slug) : null;
}

/**
 * Looks the title up on Wikidata before it is queued, so the queue only gets titles the scan can
 * work on: the right Wikidata item (never a namesake) that has at least one Wikipedia article.
 * Returns null when there is no such item. Throws when Wikidata cannot be reached, so the caller
 * can try again on the next visit.
 */
export async function resolveNavigateCandidate(
  media: unknown,
  mediaType: CandidateMediaType,
  wiki: WikidataLookup,
): Promise<NavigateCandidate | null> {
  const isGame = mediaType === "video_game";
  const wikiId = isGame
    ? await findGameWikiId(media, wiki)
    : (nonEmptyString(readPath(media, "external_ids", "wikidata_id")) ?? null);
  if (!wikiId) return null;

  const entity = await wiki.getAllSitelinksEntity(wikiId);
  if (extractAvailableLanguages(entity.entities[wikiId]?.sitelinks).length === 0) return null;

  const title = nonEmptyString(readProperty(media, mediaType === "movie" ? "title" : "name"));
  const posterPath = nonEmptyString(
    isGame ? readPath(media, "cover", "image_id") : readProperty(media, "poster_path"),
  );
  return { wikiId, title: title ?? wikiId, ...(posterPath ? { posterPath } : {}) };
}
