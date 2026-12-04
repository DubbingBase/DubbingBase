import { describe, expect, it, vi } from "vitest";
import { resolveNavigateCandidate } from "./navigate-candidate";

function fakeWiki(options: {
  byStatement?: string | null;
  search?: Array<{ id: string; label?: string; description?: string }>;
  sitelinks?: Record<string, { title: string }>;
}) {
  const wiki = {
    findWikidataIdByStatement: vi.fn(async () => options.byStatement ?? null),
    searchWikidataEntities: vi.fn(async () => ({ search: options.search ?? [] })),
    getAllSitelinksEntity: vi.fn(async (id: string) => ({
      entities: { [id]: { sitelinks: options.sitelinks ?? { enwiki: { title: "Page" } } } },
    })),
  };
  return wiki;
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
    expect(wiki.searchWikidataEntities).not.toHaveBeenCalled();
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

  it("finds a game by its IGDB id and never searches the name", async () => {
    const wiki = fakeWiki({ byStatement: "Q115641620" });
    expect(await resolveNavigateCandidate(game, "video_game", wiki)).toEqual({
      wikiId: "Q115641620",
      title: "Hades II",
      posterPath: "co9abc",
    });
    expect(wiki.findWikidataIdByStatement).toHaveBeenCalledWith("P5794", "hades-ii");
    expect(wiki.searchWikidataEntities).not.toHaveBeenCalled();
  });

  it("falls back to the name, taking only an item described as a video game with that name", async () => {
    const wiki = fakeWiki({
      search: [
        { id: "Q1", label: "Control", description: "2016 studio album by Kensington" },
        { id: "Q2", label: "Control Z", description: "2020 video game" },
        { id: "Q3", label: "Control", description: "2019 action-adventure video game" },
      ],
    });
    const result = await resolveNavigateCandidate(
      { name: "Control", slug: "control" },
      "video_game",
      wiki,
    );
    expect(result?.wikiId).toBe("Q3");
  });

  it("returns null for a game whose name only matches things that are not video games", async () => {
    const wiki = fakeWiki({
      search: [{ id: "Q1", label: "Inside", description: "2016 film" }],
    });
    expect(
      await resolveNavigateCandidate({ name: "Inside", slug: "inside" }, "video_game", wiki),
    ).toBeNull();
  });
});
