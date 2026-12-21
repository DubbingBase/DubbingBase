import { describe, expect, it } from "vitest";
import { buildScanMetadata } from "./scan-metadata";

describe("buildScanMetadata", () => {
  it("keeps every value that is present", () => {
    expect(
      buildScanMetadata({
        title: "Title",
        wikiId: "Q42",
        pageTitle: "Page",
        revisionId: 123,
        sectionHeadings: ["Doublage"],
        posterPath: "/poster.jpg",
      }),
    ).toEqual({
      title: "Title",
      wiki_id: "Q42",
      page_title: "Page",
      revision_id: 123,
      section_headings: ["Doublage"],
      poster_path: "/poster.jpg",
    });
  });

  it("leaves out missing, null and empty values rather than sending null", () => {
    const metadata = buildScanMetadata({
      title: "Title",
      wikiId: null,
      pageTitle: "",
      revisionId: null,
      sectionHeadings: ["Doublage"],
      posterPath: undefined,
    });

    expect(metadata).toEqual({ title: "Title", section_headings: ["Doublage"] });
    expect(Object.values(metadata)).not.toContain(null);
  });

  it("drops a revision that is not a positive number", () => {
    expect(buildScanMetadata({ title: "T", revisionId: 0, sectionHeadings: [] })).toEqual({
      title: "T",
      section_headings: [],
    });
  });
});
