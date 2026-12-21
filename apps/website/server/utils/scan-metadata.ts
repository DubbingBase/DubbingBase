import type { Json } from "@app/supabase/types";

export interface ScanMetadataInput {
  title: string;
  wikiId?: string | null;
  pageTitle?: string | null;
  revisionId?: number | null;
  sectionHeadings: string[];
  posterPath?: string | null;
}

function textField<K extends string>(key: K, value: string | null | undefined) {
  return value ? { [key]: value } : {};
}

/**
 * Scan metadata for `enqueue_media_extract`. The SQL function accepts only strings for `title`,
 * `wiki_id`, `page_title` and `poster_path`, so a value that is missing must be left out: a JSON
 * `null` is rejected with "Scan metadata fields have invalid types", which a media without a poster
 * or Wikidata id hit on every retry until the attempt cap archived it.
 */
export function buildScanMetadata(input: ScanMetadataInput): Record<string, Json> {
  return {
    title: input.title,
    ...textField("wiki_id", input.wikiId),
    ...textField("page_title", input.pageTitle),
    ...(typeof input.revisionId === "number" && input.revisionId > 0
      ? { revision_id: input.revisionId }
      : {}),
    section_headings: input.sectionHeadings,
    ...textField("poster_path", input.posterPath),
  };
}
