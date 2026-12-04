import { DEFAULT_LANGUAGE, isRecord, resolveLocaleLanguage } from "@app/shared-logic";
import type {
  BreadcrumbList,
  CollectionPage,
  CreativeWork,
  ItemList,
  ListItem,
  Person,
  Thing,
  WithContext,
} from "schema-dts";

/** Context of every document: the JSON-LD vocabulary is schema.org. */
export const SCHEMA_CONTEXT = "https://schema.org";

/** A schema.org node with its `@context`; `schema-dts` rejects properties its type does not have. */
export type JsonLdNode = WithContext<Thing>;

/** What a page puts in its JSON-LD script: one node, or several (missing ones are skipped). */
export type JsonLdDocument = JsonLdNode | ReadonlyArray<JsonLdNode | undefined>;

export interface BreadcrumbItem {
  name: string | null | undefined;
  /** Absolute, locale-prefixed URL. */
  url: string | null | undefined;
}

export interface NamedEntity {
  name?: string | null;
  /** Absolute URL of the entity's DubbingBase page, when it has one. */
  url?: string | null;
}

/** Cast kept in structured data: a representative sample, not hundreds of entries. */
export const STRUCTURED_DATA_CAST_LIMIT = 20;

const ISO_DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
const WIKIDATA_ID = /^Q\d+$/;

/**
 * Drops values that carry no information: `undefined`, `null`, blank strings, and arrays or objects
 * left empty once pruned. `0` and `false` are real values and stay. Typed nodes go in and the pruned
 * JSON comes out, so the result is `unknown`.
 */
export function omitEmpty(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value.trim() === "" ? undefined : value;
  if (Array.isArray(value)) {
    const items = value.map(omitEmpty).filter((item) => item !== undefined);
    return items.length > 0 ? items : undefined;
  }
  if (isRecord(value)) {
    const entries = Object.entries(value)
      .map(([key, entry]): [string, unknown] => [key, omitEmpty(entry)])
      .filter(([, entry]) => entry !== undefined);
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }
  return value;
}

/**
 * Serializes JSON-LD for an inline `<script>`: empty values are dropped and `<`, `>` and `&` are
 * escaped so no value can close the script element or open a comment.
 */
export function serializeJsonLd(value: JsonLdDocument): string {
  return (JSON.stringify(omitEmpty(value)) ?? "{}")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

/** Head script entry for `useHead({ script })`; wrap the call in a `computed` to stay reactive. */
export function jsonLdScript(value: JsonLdDocument): {
  type: "application/ld+json";
  innerHTML: string;
} {
  return { type: "application/ld+json", innerHTML: serializeJsonLd(value) };
}

/** BCP 47 tag of an app locale code (`fr` becomes `fr-FR`); unknown codes fall back to the default. */
export function jsonLdLanguage(localeCode: string): string {
  return resolveLocaleLanguage(localeCode) ?? DEFAULT_LANGUAGE;
}

/** Absolute URL of a path the page resolved with `useLocalePath()` (which owns the locale prefix). */
export function absoluteUrl(siteUrl: string, localizedPath: string): string {
  return new URL(localizedPath, siteUrl).href;
}

/**
 * The URL if it is an absolute http(s) URL, normalized; otherwise `undefined`. Protocol-relative
 * URLs (`//images.igdb.com/…`) become https; relative paths (`/supabase/…`) are dropped.
 */
export function validHttpUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed.startsWith("//") ? `https:${trimmed}` : trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** The value if it is an ISO 8601 date (`YYYY`, `YYYY-MM` or `YYYY-MM-DD`); otherwise `undefined`. */
export function isoDate(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && ISO_DATE.test(trimmed) ? trimmed : undefined;
}

/** Wikidata page of a `Q…` identifier. */
export function wikidataUrl(id: string | null | undefined): string | undefined {
  const trimmed = id?.trim();
  return trimmed && WIKIDATA_ID.test(trimmed)
    ? `https://www.wikidata.org/wiki/${trimmed}`
    : undefined;
}

/** TMDB page of a person. */
export function tmdbPersonUrl(id: number | null | undefined): string | undefined {
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0
    ? `https://www.themoviedb.org/person/${id}`
    : undefined;
}

/** Unique valid absolute URLs, in order; anything else (handles, blanks, `javascript:`) is dropped. */
export function sameAsUrls(candidates: readonly unknown[]): string[] {
  const urls = candidates.map(validHttpUrl).filter((url) => url !== undefined);
  return [...new Set(urls)];
}

/** `Person` nodes for the first `limit` named people; nameless entries are skipped. */
export function personNodes(
  people: readonly NamedEntity[],
  limit: number = STRUCTURED_DATA_CAST_LIMIT,
): Person[] {
  const nodes: Person[] = [];
  for (const person of people) {
    if (nodes.length >= limit) break;
    const name = person.name?.trim();
    if (!name) continue;
    nodes.push({ "@type": "Person", name, url: validHttpUrl(person.url) });
  }
  return nodes;
}

/**
 * `BreadcrumbList` from the trail root to the current page. Entries without a name or a valid URL
 * are skipped and positions stay consecutive; with none left there is no list.
 */
export function breadcrumbList(
  items: readonly BreadcrumbItem[],
): WithContext<BreadcrumbList> | undefined {
  const elements: ListItem[] = [];
  for (const item of items) {
    const name = item.name?.trim();
    const url = validHttpUrl(item.url);
    if (!name || !url) continue;
    elements.push({ "@type": "ListItem", position: elements.length + 1, name, item: url });
  }
  return elements.length > 0
    ? { "@context": SCHEMA_CONTEXT, "@type": "BreadcrumbList", itemListElement: elements }
    : undefined;
}

/** Entries kept in a listing's `ItemList`: the cards of the first page, never the whole catalogue. */
export const STRUCTURED_DATA_LIST_LIMIT = 50;

export interface ListingItem {
  name?: string | null;
  /** Absolute, locale-prefixed URL of the item's DubbingBase page. */
  url?: string | null;
  image?: string | null;
}

/**
 * `ItemList` of the cards a listing renders. Items without a name or a valid URL are skipped,
 * positions stay consecutive, and the list is cut at `limit`; with none left there is no list.
 */
export function itemList(
  items: readonly ListingItem[],
  limit: number = STRUCTURED_DATA_LIST_LIMIT,
): ItemList | undefined {
  const elements: ListItem[] = [];
  for (const item of items) {
    if (elements.length >= limit) break;
    const name = item.name?.trim();
    const url = validHttpUrl(item.url);
    if (!name || !url) continue;
    elements.push({
      "@type": "ListItem",
      position: elements.length + 1,
      name,
      url,
      image: validHttpUrl(item.image),
    });
  }
  return elements.length > 0
    ? { "@type": "ItemList", numberOfItems: elements.length, itemListElement: elements }
    : undefined;
}

export interface CollectionPageOptions {
  name: string;
  description?: string | null;
  url: string;
  /** App locale code of the page. */
  locale: string;
  /** Trail from the home page to this listing. */
  breadcrumb: readonly BreadcrumbItem[];
  /** Cards rendered on the first page, when they are part of the server-rendered state. */
  items?: readonly ListingItem[];
}

/** A listing as a `CollectionPage` whose main entity is its `ItemList`, plus its breadcrumb. */
export function collectionPageNodes(
  options: CollectionPageOptions,
): Array<WithContext<CollectionPage> | WithContext<BreadcrumbList> | undefined> {
  const page: WithContext<CollectionPage> = {
    "@context": SCHEMA_CONTEXT,
    "@type": "CollectionPage",
    url: options.url,
    name: options.name,
    description: options.description ?? undefined,
    inLanguage: jsonLdLanguage(options.locale),
    mainEntity: options.items ? itemList(options.items) : undefined,
  };
  return [page, breadcrumbList(options.breadcrumb)];
}

/** `CreativeWork` nodes (name and DubbingBase URL only) for the works a page mentions. */
export function creativeWorkNodes(
  works: readonly NamedEntity[],
  limit: number = STRUCTURED_DATA_CAST_LIMIT,
): CreativeWork[] {
  const nodes: CreativeWork[] = [];
  for (const work of works) {
    if (nodes.length >= limit) break;
    const name = work.name?.trim();
    const url = validHttpUrl(work.url);
    if (!name || !url) continue;
    nodes.push({ "@type": "CreativeWork", name, url });
  }
  return nodes;
}

/** Open Graph locale of an app locale code (`fr` becomes `fr_FR`). */
export function openGraphLocale(localeCode: string): string {
  return jsonLdLanguage(localeCode).replace("-", "_");
}

/**
 * Shortens text for a meta tag: whitespace is collapsed and, past `max` characters, the text is cut
 * at a word boundary and ends with a single "…" (never longer than `max`). Text without spaces,
 * such as Japanese, is cut at the limit.
 */
export function truncateMetaText(text: string, max: number = 160): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  let head = clean.slice(0, max - 1);
  const endsWord = /\s/.test(clean.charAt(max - 1));
  const lastSpace = head.lastIndexOf(" ");
  if (!endsWord && lastSpace >= max * 0.6) head = head.slice(0, lastSpace);
  // Do not leave half of a surrogate pair behind.
  if (/[\ud800-\udbff]$/.test(head)) head = head.slice(0, -1);
  return `${head.replace(/[\s,;:.\-–—]+$/u, "")}…`;
}

export type ImageMetaEntry =
  | { property: string; content: string }
  | { name: string; content: string };

/**
 * `og:image` (and `twitter:image`) meta entries for a page image. With no image there are no
 * entries at all, rather than tags with an empty `content`.
 */
export function imageMeta(
  image: string | null | undefined,
  options: { twitter?: boolean } = {},
): ImageMetaEntry[] {
  const content = image?.trim();
  if (!content) return [];
  const entries: ImageMetaEntry[] = [{ property: "og:image", content }];
  if (options.twitter !== false) entries.push({ name: "twitter:image", content });
  return entries;
}
