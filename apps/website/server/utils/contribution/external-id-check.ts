import { isRecord, readProperty } from "@app/shared-logic";
import { asString } from "../narrow";
import { TMDBClient } from "../api/tmdb";

export type ExternalIdField = "tmdb_id" | "wikidata_id";

export type ExternalIdCheck =
  /** The id exists; `verified` tells whether its name matches the profile. */
  { found: true; verified: boolean; foundName: string } | { found: false };

function nameTokens(value: string): string[] {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .sort();
}

/** Same words in any order, ignoring case and accents ("Doe, John" matches "John Doe"). */
export function namesMatch(expected: string, found: string): boolean {
  const left = nameTokens(expected);
  const right = nameTokens(found);
  return left.length > 0 && left.length === right.length && left.every((t, i) => t === right[i]);
}

async function lookupTmdbName(id: string): Promise<string | null> {
  try {
    const person = await new TMDBClient().get(`person/${id}`, undefined, "en-US");
    return asString(readProperty(person, "name")) ?? null;
  } catch (error) {
    if (error instanceof Error && error.message === "TMDB API error: 404") return null;
    throw error;
  }
}

async function lookupWikidataNames(id: string): Promise<string[] | null> {
  const url = new URL("https://www.wikidata.org/w/api.php");
  url.searchParams.set("action", "wbgetentities");
  url.searchParams.set("ids", id);
  url.searchParams.set("props", "labels|aliases");
  url.searchParams.set("format", "json");
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Wikidata API error: ${response.status}`);
  const body: unknown = await response.json();
  const entity = readProperty(readProperty(body, "entities"), id);
  if (!isRecord(entity) || readProperty(entity, "missing") !== undefined) return null;

  const names: string[] = [];
  for (const group of [readProperty(entity, "labels"), readProperty(entity, "aliases")]) {
    if (!isRecord(group)) continue;
    for (const entry of Object.values(group)) {
      for (const item of Array.isArray(entry) ? entry : [entry]) {
        const value = asString(readProperty(item, "value"));
        if (value) names.push(value);
      }
    }
  }
  return names;
}

/**
 * Looks the id up at TMDB or Wikidata and compares the name found with the profile's. A
 * provider outage throws; an id that does not exist answers `found: false`.
 */
export async function checkExternalId(
  field: ExternalIdField,
  value: string,
  expectedName: string,
): Promise<ExternalIdCheck> {
  if (field === "tmdb_id") {
    const name = await lookupTmdbName(value);
    if (name === null) return { found: false };
    return { found: true, verified: namesMatch(expectedName, name), foundName: name };
  }
  const names = await lookupWikidataNames(value);
  if (names === null) return { found: false };
  const match = names.find((name) => namesMatch(expectedName, name));
  return { found: true, verified: match !== undefined, foundName: match ?? names[0] ?? value };
}
