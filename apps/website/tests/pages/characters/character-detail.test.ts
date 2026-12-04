import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import CharacterDetail from "../../../src/pages/characters/[id].vue";
import { readJsonLd } from "../read-json-ld";

enableAutoUnmount(afterEach);

const characterId = "a5c789c6-49ea-4f9a-a6bb-41494826e92a";

registerEndpoint(`/api/characters/${characterId}`, () => ({
  id: characterId,
  name: "Ratchet",
  defaultName: "Ratchet",
  localizedNames: {},
  updatedAt: "2026-01-01T00:00:00Z",
  image: null,
  backdrop: null,
  description: "A Lombax mechanic.",
  species: "Lombax",
  appearances: [
    {
      mediaId: 1,
      contentType: "movie",
      contentId: 234004,
      title: "Ratchet & Clank",
      game: null,
      movie: { poster: null, backdrop: null, releaseYear: 2016, releaseDate: "2016-04-26" },
      show: null,
      roles: [],
    },
    {
      mediaId: 2,
      contentType: "video_game",
      contentId: 9,
      title: null,
      game: null,
      movie: null,
      show: null,
      roles: [],
    },
  ],
}));

describe("character detail", () => {
  it("describes the character as a profile about a Thing, not a Person", async () => {
    const page = await mountSuspended(CharacterDetail, { route: `/characters/${characterId}` });
    await vi.waitFor(() => expect(page.text()).toContain("Ratchet"), { timeout: 5000 });

    const nodes = await readJsonLd();
    const profile = nodes.find((node) => node["@type"] === "ProfilePage");

    expect(profile).toMatchObject({
      inLanguage: "en-US",
      mainEntity: {
        "@type": "Thing",
        name: "Ratchet",
        description: "A Lombax mechanic.",
        // Only titled works are mentioned.
        subjectOf: [
          {
            "@type": "CreativeWork",
            name: "Ratchet & Clank",
            url: expect.stringMatching(/\/movie\/234004$/),
          },
        ],
      },
    });
    expect(profile?.mainEntity).not.toHaveProperty("image");
    expect(JSON.stringify(nodes)).not.toContain('"Person"');
    expect(nodes.find((node) => node["@type"] === "BreadcrumbList")).toMatchObject({
      itemListElement: [{ name: "Home" }, { name: "Ratchet" }],
    });
  });
});
