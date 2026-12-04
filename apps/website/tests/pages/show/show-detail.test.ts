import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import ShowDetail from "../../../src/pages/show/[id].vue";
import { readJsonLd } from "../read-json-ld";

enableAutoUnmount(afterEach);

const characterId = "a5c789c6-49ea-4f9a-a6bb-41494826e92a";
const linkedRoleId = "11111111-1111-4111-8111-111111111111";
const unlinkedRoleId = "22222222-2222-4222-8222-222222222222";

registerEndpoint("/api/show/615", () => ({
  serie: {
    id: 615,
    name: "Futurama",
    original_name: "Futurama",
    original_language: "en",
    first_air_date: "1999-03-28",
    seasons: [],
  },
  aggregateCredits: {
    cast: [
      {
        id: 15831,
        name: "Billy West",
        roles: [
          { credit_id: "5256c8c219c2956ff604858a", character: "Philip J. Fry", episode_count: 140 },
        ],
      },
      {
        id: 7,
        name: "Katey Sagal",
        roles: [{ credit_id: "5256c8c219c2956ff604858b", character: "Leela", episode_count: 140 }],
      },
      {
        id: 8,
        name: "Maurice LaMarche",
        roles: [
          { credit_id: "5256c8c219c2956ff604858c", character: "Kif Kroker", episode_count: 90 },
        ],
      },
    ],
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
          actor_id: 15831,
          character_name: "Fry",
          voice_actor_id: 10,
          show_character_id: linkedRoleId,
          character_id: characterId,
        },
        {
          id: 2,
          actor_id: 7,
          character_name: "Leela",
          voice_actor_id: 11,
          // A show role that is not linked to a DubbingBase character has no public page.
          show_character_id: unlinkedRoleId,
          character_id: null,
        },
        { id: 3, actor_id: 8, character_name: "Kif", voice_actor_id: 12 },
      ],
    },
  ],
  voiceActors: [
    { id: 10, firstname: "Gilles", lastname: "Laurent", profile_picture: null },
    { id: 11, firstname: "Odile", lastname: "Schmitt", profile_picture: null },
    { id: 12, firstname: "Pierre", lastname: "Dourlens", profile_picture: null },
  ],
}));

describe("show detail", () => {
  it("links a credit's character to the DubbingBase character page its show role belongs to", async () => {
    const page = await mountSuspended(ShowDetail, { route: "/show/615" });
    // The show loads after the page is mounted.
    await vi.waitFor(() => expect(page.text()).toContain("Gilles Laurent"), { timeout: 5000 });

    expect(page.findAll(`a[href="/characters/${characterId}"]`).length).toBeGreaterThan(0);
  });

  it("does not link visitors to the internal page of a show role that is not linked", async () => {
    const page = await mountSuspended(ShowDetail, { route: "/show/615" });
    // The show loads after the page is mounted.
    await vi.waitFor(() => expect(page.text()).toContain("Gilles Laurent"), { timeout: 5000 });

    expect(page.find(`a[href^="/character/show/"]`).exists()).toBe(false);
    // Only the linked role opens a character page.
    expect(
      page
        .findAll('a[href^="/characters/"]')
        .every((link) => link.attributes("href") === `/characters/${characterId}`),
    ).toBe(true);
  });

  it("describes the cast as plain Person nodes and omits the empty image", async () => {
    const page = await mountSuspended(ShowDetail, { route: "/show/615" });
    // The show loads after the page is mounted.
    await vi.waitFor(() => expect(page.text()).toContain("Gilles Laurent"), { timeout: 5000 });

    const nodes = await readJsonLd();
    const series = nodes.find((node) => node["@type"] === "TVSeries");
    expect(series).toMatchObject({ name: "Futurama" });
    expect(series).not.toHaveProperty("image");
    expect(series).not.toHaveProperty("inLanguage");
    expect(series?.actor).toEqual([
      { "@type": "Person", name: "Billy West", url: expect.stringMatching(/\/actor\/15831$/) },
      { "@type": "Person", name: "Katey Sagal", url: expect.stringMatching(/\/actor\/7$/) },
      { "@type": "Person", name: "Maurice LaMarche", url: expect.stringMatching(/\/actor\/8$/) },
    ]);
    expect(JSON.stringify(nodes)).not.toContain("PerformanceRole");
  });
});
