import { readPath, readProperty } from "@app/shared-logic";
import { extractAvailableLanguages, type WikipediaCache } from "./cache/wikipedia";

/** What the scan needs to skip its own lookups: the Wikidata item and how to show the title. */
export type NavigateCandidate = {
  wikiId: string;
  title: string;
  /** TMDB poster path of the movie or show. */
  posterPath?: string;
};

/** The Wikidata lookups the check needs. */
export type WikidataLookup = Pick<WikipediaCache, "getAllSitelinksEntity">;

type CandidateMediaType = "movie" | "tv";

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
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
  const wikiId = nonEmptyString(readPath(media, "external_ids", "wikidata_id")) ?? null;
  if (!wikiId) return null;

  const entity = await wiki.getAllSitelinksEntity(wikiId);
  if (extractAvailableLanguages(entity.entities[wikiId]?.sitelinks).length === 0) return null;

  const title = nonEmptyString(readProperty(media, mediaType === "movie" ? "title" : "name"));
  const posterPath = nonEmptyString(readProperty(media, "poster_path"));
  return { wikiId, title: title ?? wikiId, ...(posterPath ? { posterPath } : {}) };
}
