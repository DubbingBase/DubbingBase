import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import DetailsHero from "../../../src/components/layout/details/DetailsHero.vue";
import DetailsMetaChip from "../../../src/components/layout/details/DetailsMetaChip.vue";
import GameDetail from "../../../src/pages/game/[id].vue";
import { MEDIA_CAST_PAGE_SIZE } from "../../../src/utils/media-cast";

enableAutoUnmount(afterEach);

registerEndpoint("/api/game/257077", () => ({
  game: {
    id: 257077,
    name: "Winterfold",
    slug: "the-dark-pictures-anthology-winterfold",
    genres: [{ id: 31, name: "Adventure" }],
    involved_companies: [
      {
        id: 1,
        company: { id: 1, name: "Supermassive Games" },
        developer: true,
        publisher: false,
      },
      {
        id: 2,
        company: { id: 2, name: "Bandai Namco Entertainment" },
        developer: false,
        publisher: true,
      },
    ],
  },
  game_data_status: "available",
  characters: [],
  dubbingProjects: [],
}));

registerEndpoint("/api/game/178361", () => ({
  game: {
    id: 178361,
    name: "The Dark Pictures Anthology: The Devil in Me",
    slug: "the-dark-pictures-anthology-the-devil-in-me",
    first_release_date: 1668729600,
    rating: 69,
    platforms: [
      { id: 169, name: "Xbox Series X|S" },
      { id: 48, name: "PlayStation 4" },
      { id: 6, name: "PC (Microsoft Windows)" },
      { id: 167, name: "PlayStation 5" },
      { id: 49, name: "Xbox One" },
    ],
  },
  game_data_status: "available",
  characters: [{ id: 1, name: "Alex" }],
  dubbingProjects: [],
}));

const aliceId = "dc76b1e1-eece-41c9-9da5-12ac425a9883";
const aliceCharacterId = "a5c789c6-49ea-4f9a-a6bb-41494826e92a";
const connorId = "0b3d0a9e-6d6a-4d8e-9a53-5f0a2f1c7e11";

registerEndpoint("/api/game/14362", () => ({
  game: { id: 14362, name: "Detroit: Become Human" },
  game_data_status: "available",
  characters: [
    {
      id: 5009,
      name: "Alice",
      url: "https://www.igdb.com/characters/alice",
      game_character_id: aliceId,
      character_id: aliceCharacterId,
      mug_shot: { image_id: "abc123" },
    },
    { id: 11768, name: "Amanda" },
    // A local role that is not linked to a DubbingBase character has no public page.
    { id: 11769, name: "Connor", game_character_id: connorId },
  ],
  dubbingProjects: [],
}));

registerEndpoint("/api/game/1942", () => ({
  game: { id: 1942, name: "The Witcher 3: Wild Hunt" },
  game_data_status: "available",
  characters: Array.from({ length: MEDIA_CAST_PAGE_SIZE + 3 }, (_, index) => ({
    id: 9000 + index,
    name: `Witcher Character ${String(index + 1).padStart(3, "0")}`,
  })),
  dubbingProjects: [],
}));

describe("game detail", () => {
  it("links the character name and portrait to the DubbingBase character page", async () => {
    const page = await mountSuspended(GameDetail, { route: "/game/14362" });
    const [portraitLink, nameLink] = page.findAll(`a[href="/characters/${aliceCharacterId}"]`);

    expect(portraitLink?.get("img").attributes("src")).toContain("abc123");
    expect(nameLink?.text()).toBe("Alice");
    expect(nameLink?.classes()).toContain("hover:underline");
    expect(nameLink?.classes()).not.toContain("underline");
    expect(page.get('[title="Amanda"]').element.closest("a")).toBeNull();
    expect(page.get('[title="Amanda"]').find("a").exists()).toBe(false);
  });

  it("does not link visitors to the internal role page of an unlinked character", async () => {
    const page = await mountSuspended(GameDetail, { route: "/game/14362" });

    expect(page.find(`a[href="/character/game/${connorId}"]`).exists()).toBe(false);
    expect(page.get('[title="Connor"]').find("a").exists()).toBe(false);
  });

  it("links the character's IGDB page from the IGDB logo", async () => {
    const page = await mountSuspended(GameDetail, { route: "/game/14362" });
    const igdbLinks = page.findAll('a[href^="https://www.igdb.com/characters/"]');

    expect(igdbLinks).toHaveLength(1);
    expect(igdbLinks[0]?.attributes()).toMatchObject({
      href: "https://www.igdb.com/characters/alice",
      target: "_blank",
      rel: "noopener noreferrer",
      "aria-label": "Alice (IGDB)",
    });
    expect(igdbLinks[0]?.get("svg").attributes("aria-hidden")).toBe("true");
  });

  it("omits the empty release-year pill and shows an empty Cast & crew section", async () => {
    const page = await mountSuspended(GameDetail, { route: "/game/257077" });

    expect(
      page
        .getComponent(DetailsHero)
        .findAllComponents(DetailsMetaChip)
        .map((chip) => chip.text()),
    ).toEqual(["IGDB"]);
    const details = page.get("#game-details");
    expect(details.get("summary").text()).toBe("Game details");
    expect(details.findAll("dd").map((value) => value.text())).toEqual([
      "Supermassive Games",
      "Bandai Namco Entertainment",
      "Adventure",
    ]);
    expect(page.getComponent(DetailsHero).get("a").attributes("href")).toBe(
      "https://www.igdb.com/games/the-dark-pictures-anthology-winterfold",
    );
    for (const role of ["Developer", "Publisher"]) {
      const term = details.get(`dt[title="${role}"]`);
      expect(term.get(".sr-only").text()).toBe(role);
      expect(term.get("svg").attributes("aria-hidden")).toBe("true");
    }
    expect(page.findAll("h2").map((heading) => heading.text())).toContain("Cast & crew");
    expect(page.text()).toContain("No cast information available");
    expect(page.text()).not.toContain("0 / 0 roles");
    expect(page.find('input[type="search"]').exists()).toBe(false);
  });

  it("matches the shared hero and makes the full platform list available in the synopsis", async () => {
    const page = await mountSuspended(GameDetail, { route: "/game/178361" });

    const hero = page.getComponent(DetailsHero);
    expect(hero.findAllComponents(DetailsMetaChip).map((chip) => chip.text())).toEqual([
      "2022",
      "6.9",
      "IGDB",
    ]);
    const sectionHeadings = page.findAll("section h2").map((heading) => heading.text());
    expect(sectionHeadings).toEqual(["Synopsis", "Cast & crew"]);
    const details = page.get("#game-details");
    expect(details.attributes("open")).toBeUndefined();
    expect(details.get("dt").text()).toBe("Platforms");
    expect(details.get("dd").text()).toBe(
      "Xbox Series X|S, PlayStation 4, PC (Microsoft Windows), PlayStation 5, Xbox One",
    );
    expect(page.text()).toContain("Alex");
    expect(page.text()).toContain("1 / 1 roles");

    await page.get('input[type="search"]').setValue("missing");
    await vi.waitFor(() => expect(page.text()).toContain("No results found"));
    expect(page.text()).not.toContain("0 / 0 roles");

    await page.get('input[type="search"]').setValue("");
    await vi.waitFor(() => expect(page.text()).toContain("Alex"));
  });

  it("reveals large casts progressively without a pager and searches across all roles", async () => {
    const page = await mountSuspended(GameDetail, { route: "/game/1942" });
    const lastInitialName = `Witcher Character ${String(MEDIA_CAST_PAGE_SIZE).padStart(3, "0")}`;
    const lastOverallName = `Witcher Character ${String(MEDIA_CAST_PAGE_SIZE + 3).padStart(3, "0")}`;

    expect(page.findAll('nav[aria-label*="agination"]')).toHaveLength(0);
    expect(page.text()).toContain(`${MEDIA_CAST_PAGE_SIZE} / ${MEDIA_CAST_PAGE_SIZE + 3} roles`);
    expect(page.find(`[title="${lastInitialName}"]`).exists()).toBe(true);
    expect(page.find(`[title="${lastOverallName}"]`).exists()).toBe(false);

    // Search filters the entire cast, including roles beyond the initial visible batch.
    await page.get('input[type="search"]').setValue(lastOverallName);
    await vi.waitFor(() => expect(page.find(`[title="${lastOverallName}"]`).exists()).toBe(true));
    expect(page.text()).toContain("1 / 1 roles");

    await page.get('input[type="search"]').setValue("");
    await vi.waitFor(() =>
      expect(page.text()).toContain(`${MEDIA_CAST_PAGE_SIZE} / ${MEDIA_CAST_PAGE_SIZE + 3} roles`),
    );

    const showMoreButton = page
      .findAll("button")
      .find((button) => button.text().includes("Show more (3 remaining)"));
    expect(showMoreButton).toBeDefined();
    await showMoreButton!.trigger("click");

    expect(page.find(`[title="${lastOverallName}"]`).exists()).toBe(true);
    expect(page.text()).toContain(
      `${MEDIA_CAST_PAGE_SIZE + 3} / ${MEDIA_CAST_PAGE_SIZE + 3} roles`,
    );
    expect(page.findAll("button").some((button) => button.text().includes("Show more"))).toBe(
      false,
    );
  });
});
