import { describe, expect, it, vi } from "vitest";
import { resolveNavigateCandidate } from "./navigate-candidate";

function fakeWiki(options: { sitelinks?: Record<string, { title: string }> }) {
  return {
    getAllSitelinksEntity: vi.fn(async (id: string) => ({
      entities: { [id]: { sitelinks: options.sitelinks ?? { enwiki: { title: "Page" } } } },
    })),
  };
}

const movie = {
  title: "The Father",
  poster_path: "/p.jpg",
  external_ids: { wikidata_id: "Q100" },
};

describe("resolveNavigateCandidate", () => {
  it("uses the Wikidata item TMDB already knows for a movie or show", async () => {
    const wiki = fakeWiki({});
    expect(await resolveNavigateCandidate(movie, "movie", wiki)).toEqual({
      wikiId: "Q100",
      title: "The Father",
      posterPath: "/p.jpg",
    });
  });

  it("reads a show's name", async () => {
    const wiki = fakeWiki({});
    const show = { name: "Euphoria", external_ids: { wikidata_id: "Q200" } };
    expect(await resolveNavigateCandidate(show, "tv", wiki)).toEqual({
      wikiId: "Q200",
      title: "Euphoria",
    });
  });

  it("returns null without a Wikidata item", async () => {
    expect(
      await resolveNavigateCandidate({ title: "X", external_ids: {} }, "movie", fakeWiki({})),
    ).toBeNull();
  });

  it("returns null when the item has no Wikipedia article", async () => {
    const wiki = fakeWiki({ sitelinks: { commonswiki: { title: "Category:X" } } });
    expect(await resolveNavigateCandidate(movie, "movie", wiki)).toBeNull();
    const none = fakeWiki({ sitelinks: {} });
    expect(await resolveNavigateCandidate(movie, "movie", none)).toBeNull();
  });
});
