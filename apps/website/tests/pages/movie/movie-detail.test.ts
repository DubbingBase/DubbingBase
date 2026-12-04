import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import MovieDetail from "../../../src/pages/movie/[id].vue";
import { readHeadTags, readJsonLd } from "../read-json-ld";

enableAutoUnmount(afterEach);

const characterId = "a5c789c6-49ea-4f9a-a6bb-41494826e92a";
const linkedRoleId = "11111111-1111-4111-8111-111111111111";
const unlinkedRoleId = "22222222-2222-4222-8222-222222222222";

registerEndpoint("/api/movie/234004", () => ({
  movie: {
    id: 234004,
    title: "Ratchet & Clank",
    original_language: "en",
    release_date: "2016-04-26",
    credits: {
      cast: [
        { id: 19506, name: "James Arnold Taylor", character: "Ratchet (voice)" },
        { id: 7, name: "David Kaye", character: "Clank (voice)" },
        { id: 8, name: "Jim Ward", character: "Captain Qwark (voice)" },
      ],
    },
  },
  dubbingProjects: [
    {
      id: 9,
      language: "fr-FR",
      studio_data: null,
      crew: [],
      works: [
        {
          id: 1,
          actor_id: 19506,
          character_name: "Ratchet",
          voice_actor_id: 10,
          movie_character_id: linkedRoleId,
          character_id: characterId,
        },
        {
          id: 2,
          actor_id: 7,
          character_name: "Clank",
          voice_actor_id: 11,
          // A film role that is not linked to a DubbingBase character has no public page.
          movie_character_id: unlinkedRoleId,
          character_id: null,
        },
        { id: 3, actor_id: 8, character_name: "Qwark", voice_actor_id: 12 },
      ],
    },
  ],
  voiceActors: [
    { id: 10, firstname: "Lucas", lastname: "Hauchard", profile_picture: null },
    { id: 11, firstname: "Gilles", lastname: "Morvan", profile_picture: null },
    { id: 12, firstname: "Bruno", lastname: "Choël", profile_picture: null },
  ],
}));

describe("movie detail", () => {
  it("links a credit's character to the DubbingBase character page its film role belongs to", async () => {
    const page = await mountSuspended(MovieDetail, { route: "/movie/234004" });

    expect(page.findAll(`a[href="/characters/${characterId}"]`).length).toBeGreaterThan(0);
  });

  it("does not link visitors to the internal page of a film role that is not linked", async () => {
    const page = await mountSuspended(MovieDetail, { route: "/movie/234004" });

    expect(page.find(`a[href="/character/movie/${unlinkedRoleId}"]`).exists()).toBe(false);
    expect(page.find(`a[href^="/character/movie/"]`).exists()).toBe(false);
    // Only the linked role opens a character page: the credits of the other two roles do not.
    expect(
      page
        .findAll('a[href^="/characters/"]')
        .every((link) => link.attributes("href") === `/characters/${characterId}`),
    ).toBe(true);
  });

  it("describes the cast as plain Person nodes and omits the empty image", async () => {
    await mountSuspended(MovieDetail, { route: "/movie/234004" });

    const nodes = await readJsonLd();
    const movie = nodes.find((node) => node["@type"] === "Movie");
    expect(movie).toMatchObject({ name: "Ratchet & Clank" });
    expect(movie).not.toHaveProperty("image");
    // No poster or backdrop: the generated card stands in, and no image tag has an empty content.
    const headTags = await readHeadTags();
    expect(headTags).toContain(
      'property="og:image" content="https://dubbingbase.com/og/movie/234004.png',
    );
    expect(headTags).not.toContain('content=""');
    // The UI locale is not the work's language, so none is claimed.
    expect(movie).not.toHaveProperty("inLanguage");
    expect(movie?.actor).toEqual([
      {
        "@type": "Person",
        name: "James Arnold Taylor",
        url: expect.stringMatching(/\/actor\/19506$/),
      },
      { "@type": "Person", name: "David Kaye", url: expect.stringMatching(/\/actor\/7$/) },
      { "@type": "Person", name: "Jim Ward", url: expect.stringMatching(/\/actor\/8$/) },
    ]);
    expect(JSON.stringify(nodes)).not.toContain("PerformanceRole");
    expect(nodes.find((node) => node["@type"] === "BreadcrumbList")).toMatchObject({
      itemListElement: [
        { position: 1, name: "Home" },
        { position: 2, name: "Movies" },
        { position: 3, name: "Ratchet & Clank" },
      ],
    });
  });
});
