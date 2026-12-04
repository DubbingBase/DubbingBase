import { describe, expect, it, vi } from "vitest";
import { resolveNavigateCandidate } from "./navigate-candidate";

function fakeWiki(options: {
  byStatement?: string | null;
  sitelinks?: Record<string, { title: string }>;
}) {
  return {
    findWikidataIdByStatement: vi.fn(async () => options.byStatement ?? null),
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
const game = { name: "Hades II", slug: "hades-ii", cover: { image_id: "co9abc" } };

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

  it("finds a game by its IGDB id", async () => {
    const wiki = fakeWiki({ byStatement: "Q115641620" });
    expect(await resolveNavigateCandidate(game, "video_game", wiki)).toEqual({
      wikiId: "Q115641620",
      title: "Hades II",
      posterPath: "co9abc",
    });
    expect(wiki.findWikidataIdByStatement).toHaveBeenCalledWith("P5794", "hades-ii");
  });

  it("does not queue a game Wikidata has no IGDB id for, and does not guess from its name", async () => {
    const wiki = fakeWiki({ byStatement: null });
    expect(await resolveNavigateCandidate(game, "video_game", wiki)).toBeNull();
    expect(wiki.getAllSitelinksEntity).not.toHaveBeenCalled();
    expect(await resolveNavigateCandidate({ name: "Hades II" }, "video_game", wiki)).toBeNull();
  });

  it("returns null for a game whose item has no Wikipedia article", async () => {
    const wiki = fakeWiki({ byStatement: "Q1", sitelinks: {} });
    expect(await resolveNavigateCandidate(game, "video_game", wiki)).toBeNull();
  });
});
