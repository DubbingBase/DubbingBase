import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isRecord, readProperty } from "@app/shared-logic";
import jsonld from "jsonld";

const contextFile = resolve(import.meta.dirname, "../fixtures/schemaorg-context.jsonld");
const SCHEMA_ORG_URLS = new Set(["https://schema.org", "https://schema.org/"]);

/**
 * The pinned schema.org context without its `@vocab`. With `@vocab`, any unknown key would expand
 * into the vocabulary and pass; without it, an undefined term cannot expand and safe mode throws.
 */
function loadTerms(): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(contextFile, "utf8"));
  const terms = readProperty(parsed, "@context");
  if (!isRecord(terms)) throw new Error("The pinned schema.org context has no @context");
  return Object.fromEntries(Object.entries(terms).filter(([term]) => term !== "@vocab"));
}

const terms = loadTerms();

/** Serves the pinned context for schema.org and refuses every other URL: no network in tests. */
async function documentLoader(url: string) {
  if (!SCHEMA_ORG_URLS.has(url)) throw new Error(`Unexpected remote document: ${url}`);
  return {
    contextUrl: null,
    documentUrl: url,
    document: { "@context": terms },
  };
}

/**
 * Expands the documents against the pinned schema.org context in safe mode. A key or type the
 * context does not define makes the expansion throw, and the error names it.
 */
export async function expandWithSchemaOrg(documents: readonly unknown[]): Promise<unknown[]> {
  const expanded: unknown[] = [];
  for (const document of documents) {
    try {
      expanded.push(...(await jsonld.expand(document, { safe: true, documentLoader })));
    } catch (error) {
      // jsonld keeps the offending key and the reason in `details`, not in the message.
      const details = readProperty(error, "details");
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`${reason} ${details === undefined ? "" : JSON.stringify(details)}`);
    }
  }
  return expanded;
}
