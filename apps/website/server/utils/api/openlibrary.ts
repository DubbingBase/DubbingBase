import { createCacheNamespace, SimpleCache } from "../cache";
import { buildCacheKey } from "../cache/constants";
import { edgeCache } from "../cache/edge";
import { readProperty, type Audiobook, type OpenLibraryAuthor } from "@app/shared-logic";

const OPENLIBRARY_EDGE_TTL = 24 * 60 * 60;

export function buildOpenLibraryCoverUrl(coverId: number, size: "S" | "M" | "L" = "L"): string {
  return `https://covers.openlibrary.org/b/id/${coverId}-${size}.jpg`;
}

interface OpenLibraryDoc {
  key?: string;
  title?: string;
  author_name?: string[];
  first_publish_year?: number;
  cover_i?: number;
  isbn?: string[];
  language?: string[];
  edition_count?: number;
  ratings_average?: number;
  ratings_count?: number;
}

interface OpenLibraryWorkResponse {
  title?: string;
  description?: string | { type: string; value: string };
  covers?: number[];
  authors?: Array<{ author: { key: string }; type?: { key: string } }>;
  first_publish_date?: string;
  subjects?: string[];
}

interface OpenLibraryAuthorResponse {
  name?: string;
  personal_name?: string;
  birth_date?: string;
  death_date?: string;
}

interface OpenLibraryIsbnResponse {
  title?: string;
  description?: string | { value: string };
  covers?: number[];
  publish_date?: string;
  works?: Array<{ key: string }>;
}

// Open Library responses are untrusted JSON: each field is kept only when it has the expected
// type, so a malformed field is dropped instead of crashing later code.
function optString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function optNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function optStringArray(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : undefined;
}

function optNumberArray(value: unknown): number[] | undefined {
  return Array.isArray(value)
    ? value.filter((item): item is number => typeof item === "number")
    : undefined;
}

function parseDescription(value: unknown): string | { type: string; value: string } | undefined {
  if (typeof value === "string") return value;
  const text = readProperty(value, "value");
  return typeof text === "string"
    ? { type: optString(readProperty(value, "type")) ?? "", value: text }
    : undefined;
}

function parseDoc(value: unknown): OpenLibraryDoc {
  return {
    key: optString(readProperty(value, "key")),
    title: optString(readProperty(value, "title")),
    author_name: optStringArray(readProperty(value, "author_name")),
    first_publish_year: optNumber(readProperty(value, "first_publish_year")),
    cover_i: optNumber(readProperty(value, "cover_i")),
    isbn: optStringArray(readProperty(value, "isbn")),
    language: optStringArray(readProperty(value, "language")),
    edition_count: optNumber(readProperty(value, "edition_count")),
    ratings_average: optNumber(readProperty(value, "ratings_average")),
    ratings_count: optNumber(readProperty(value, "ratings_count")),
  };
}

function parseWork(value: unknown): OpenLibraryWorkResponse {
  const rawAuthors = readProperty(value, "authors");
  const authors: NonNullable<OpenLibraryWorkResponse["authors"]> = [];
  if (Array.isArray(rawAuthors)) {
    for (const item of rawAuthors) {
      const key = optString(readProperty(readProperty(item, "author"), "key"));
      if (key) authors.push({ author: { key } });
    }
  }
  return {
    title: optString(readProperty(value, "title")),
    description: parseDescription(readProperty(value, "description")),
    covers: optNumberArray(readProperty(value, "covers")),
    authors: Array.isArray(rawAuthors) ? authors : undefined,
    first_publish_date: optString(readProperty(value, "first_publish_date")),
    subjects: optStringArray(readProperty(value, "subjects")),
  };
}

function parseIsbnEdition(value: unknown): OpenLibraryIsbnResponse {
  return {
    title: optString(readProperty(value, "title")),
    description: parseDescription(readProperty(value, "description")),
    covers: optNumberArray(readProperty(value, "covers")),
    publish_date: optString(readProperty(value, "publish_date")),
  };
}

const OPENLIBRARY_AUTHOR_CACHE = createCacheNamespace<string | null>();

function isOpenLibraryAuthorResponse(value: unknown): value is OpenLibraryAuthorResponse {
  if (typeof value !== "object" || value === null) return false;
  return (
    (!("name" in value) || typeof value.name === "string") &&
    (!("personal_name" in value) || typeof value.personal_name === "string")
  );
}

export class OpenLibraryClient {
  private baseUrl = "https://openlibrary.org";
  private cache: SimpleCache;
  private userAgent = "DubbingBase/1.0 (https://dubbingbase.com; contact@dubbingbase.com)";

  constructor(cache: SimpleCache) {
    this.cache = cache;
  }

  async searchBooks(query: string, signal?: AbortSignal): Promise<Audiobook[]> {
    // Search results are low-reuse and do not use persistent KV.
    const trimmed = query.trim();
    if (!trimmed || trimmed.length < 2) return [];

    try {
      const params = new URLSearchParams({
        q: trimmed,
        limit: "20",
        fields:
          "key,title,author_name,first_publish_year,cover_i,isbn,edition_count,ratings_average,ratings_count",
      });
      const url = `${this.baseUrl}/search.json?${params}`;
      const res = await fetch(url, {
        headers: {
          "User-Agent": this.userAgent,
          Accept: "application/json",
        },
        signal: signal ?? AbortSignal.timeout(8000),
      });

      if (!res.ok) {
        throw new Error(`OpenLibrary search failed with status: ${res.status}`);
      }

      const raw: unknown = await res.json();
      const rawDocs = readProperty(raw, "docs");
      if (rawDocs !== undefined && !Array.isArray(rawDocs)) {
        throw new Error("Invalid OpenLibrary search response: docs is not an array");
      }
      const docs = (rawDocs ?? []).map(parseDoc);

      const books: Audiobook[] = [];
      for (const doc of docs) {
        if (!doc.key || !doc.title) continue;

        // Extract numeric ID from key (e.g. "/works/OL82563W" -> 82563)
        const match = doc.key.match(/\/works\/OL(\d+)W/i);
        let id: number | null = null;
        if (match && match[1]) {
          id = parseInt(match[1], 10);
        } else if (doc.isbn && doc.isbn[0]) {
          const numericIsbn = parseInt(doc.isbn[0].replace(/[^0-9]/g, ""), 10);
          if (!isNaN(numericIsbn) && numericIsbn > 0) {
            id = numericIsbn;
          }
        }

        if (!id || isNaN(id)) continue;

        const coverUrl = doc.cover_i ? buildOpenLibraryCoverUrl(doc.cover_i, "L") : null;

        const authors: OpenLibraryAuthor[] = (doc.author_name || []).map((name) => ({
          name,
        }));

        books.push({
          id,
          title: doc.title,
          name: doc.title,
          authors,
          author_name: doc.author_name?.[0] || "",
          cover_url: coverUrl,
          cover_id: doc.cover_i || null,
          first_publish_year: doc.first_publish_year || null,
          first_publish_date: doc.first_publish_year ? String(doc.first_publish_year) : null,
          publish_date: doc.first_publish_year ? `${doc.first_publish_year}-01-01` : null,
          release_date: doc.first_publish_year ? `${doc.first_publish_year}-01-01` : null,
          isbn: doc.isbn?.[0] || null,
          media_type: "audiobook",
          popularity: doc.edition_count ? Math.sqrt(doc.edition_count) * 5 : 0,
          vote_average: doc.ratings_average ? doc.ratings_average * 2 : 0,
          vote_count: doc.ratings_count || 0,
        });
      }

      return books;
    } catch (err) {
      if (!signal?.aborted) console.error("OpenLibrary search error:", err);
      throw err;
    }
  }

  async getAuthorName(authorKey: string): Promise<string> {
    const cleanKey = authorKey.replace(/^\//, "").replace(/^authors\//, "");
    const cacheKey = buildCacheKey({
      provider: "openlibrary",
      resource: "author",
      id: cleanKey,
    });
    const authorName = await this.cache.getOrFetch(
      OPENLIBRARY_AUTHOR_CACHE,
      cacheKey,
      async (): Promise<string | null> => {
        try {
          const url = `${this.baseUrl}/authors/${cleanKey}.json`;
          const res = await fetch(url, {
            headers: {
              "User-Agent": this.userAgent,
              Accept: "application/json",
            },
            signal: AbortSignal.timeout(6000),
            ...edgeCache(OPENLIBRARY_EDGE_TTL),
          });

          if (!res.ok) return null;

          const data: unknown = await res.json();
          if (!isOpenLibraryAuthorResponse(data)) return null;
          const name = data.name || data.personal_name;
          return name || null;
        } catch (err) {
          console.error(`Failed to fetch OpenLibrary author ${cleanKey}:`, err);
          return null;
        }
      },
      { cachePolicy: "persistent", ttl: "STABLE" },
    );
    return authorName ?? "";
  }

  async getBook(id: number): Promise<Audiobook | null> {
    try {
      // Try work endpoint first
      const workUrl = `${this.baseUrl}/works/OL${id}W.json`;
      const res = await fetch(workUrl, {
        headers: {
          "User-Agent": this.userAgent,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(8000),
        ...edgeCache(OPENLIBRARY_EDGE_TTL),
      });

      if (!res.ok) {
        // If not found as OL work and is valid ISBN (10 or 13 digits), try ISBN endpoint
        if (res.status === 404 && id > 100000000) {
          const book = await this.getBookByIsbn(id);
          return book;
        }
        if (res.status === 404) return null;
        throw new Error(`OpenLibrary API error: ${res.status}`);
      }

      const data = parseWork(await res.json());
      if (!data.title) return null;

      let description = "";
      if (typeof data.description === "string") {
        description = data.description;
      } else if (data.description && typeof data.description === "object") {
        description = data.description.value || "";
      }

      const validCovers = (data.covers || []).filter((c) => c && c > 0);
      const coverId = validCovers[0] || null;
      const coverUrl = coverId ? buildOpenLibraryCoverUrl(coverId, "L") : null;

      const authors: OpenLibraryAuthor[] = [];
      if (data.authors && Array.isArray(data.authors)) {
        for (const item of data.authors) {
          if (item?.author?.key) {
            const authorName = await this.getAuthorName(item.author.key);
            if (authorName) {
              authors.push({
                id: item.author.key,
                name: authorName,
              });
            }
          }
        }
      }

      let publishYear: number | null = null;
      if (data.first_publish_date) {
        const yearMatch = data.first_publish_date.match(/\b(19\d\d|20\d\d)\b/);
        if (yearMatch && yearMatch[1]) {
          publishYear = parseInt(yearMatch[1], 10);
        }
      }

      const book: Audiobook = {
        id,
        title: data.title,
        name: data.title,
        description,
        authors,
        author_name: authors[0]?.name || "",
        cover_url: coverUrl,
        cover_id: coverId,
        first_publish_year: publishYear,
        first_publish_date: data.first_publish_date || null,
        publish_date: publishYear ? `${publishYear}-01-01` : null,
        release_date: publishYear ? `${publishYear}-01-01` : null,
        subjects: data.subjects?.slice(0, 10) || [],
        media_type: "audiobook",
      };

      return book;
    } catch (err) {
      console.error(`Failed to fetch OpenLibrary book ${id}:`, err);
      throw err;
    }
  }

  private async getBookByIsbn(isbn: number): Promise<Audiobook | null> {
    try {
      const url = `${this.baseUrl}/isbn/${isbn}.json`;
      const res = await fetch(url, {
        headers: {
          "User-Agent": this.userAgent,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(8000),
        ...edgeCache(OPENLIBRARY_EDGE_TTL),
      });

      if (!res.ok) {
        if (res.status === 404) return null;
        throw new Error(`OpenLibrary API error: ${res.status}`);
      }

      const data = parseIsbnEdition(await res.json());

      if (!data.title) return null;

      const validCovers = (data.covers || []).filter((c) => c && c > 0);
      const coverId = validCovers[0] || null;
      const coverUrl = coverId ? buildOpenLibraryCoverUrl(coverId, "L") : null;

      let publishYear: number | null = null;
      if (data.publish_date) {
        const yearMatch = data.publish_date.match(/\b(19\d\d|20\d\d)\b/);
        if (yearMatch && yearMatch[1]) {
          publishYear = parseInt(yearMatch[1], 10);
        }
      }

      let description = "";
      if (typeof data.description === "string") {
        description = data.description;
      } else if (data.description && typeof data.description === "object") {
        description = data.description.value || "";
      }

      const book: Audiobook = {
        id: isbn,
        title: data.title,
        name: data.title,
        description,
        authors: [],
        author_name: "",
        cover_url: coverUrl,
        cover_id: coverId,
        first_publish_year: publishYear,
        first_publish_date: data.publish_date || null,
        publish_date: publishYear ? `${publishYear}-01-01` : null,
        release_date: publishYear ? `${publishYear}-01-01` : null,
        isbn: String(isbn),
        media_type: "audiobook",
      };

      return book;
    } catch (err) {
      console.error(`Failed to fetch OpenLibrary book by ISBN ${isbn}:`, err);
      throw err;
    }
  }
}
