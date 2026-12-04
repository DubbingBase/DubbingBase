import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import Games from "../../../src/pages/games.vue";
import { readJsonLd } from "../read-json-ld";

enableAutoUnmount(afterEach);

registerEndpoint("/api/media-catalog", () => ({
  data: [
    { id: 257077, title: "Winterfold", coverUrl: null, href: "/game/257077" },
    { id: 5, title: "", coverUrl: null, href: "/game/5" },
  ],
  pagination: { page: 1, pageSize: 12, totalItems: 2, totalPages: 1 },
}));

describe("games listing", () => {
  it("lists the first page of cards in a CollectionPage", async () => {
    const page = await mountSuspended(Games, { route: "/games" });
    await vi.waitFor(() => expect(page.text()).toContain("Winterfold"), { timeout: 5000 });

    const collection = (await readJsonLd()).find((node) => node["@type"] === "CollectionPage");

    expect(collection).toMatchObject({
      mainEntity: {
        numberOfItems: 1,
        itemListElement: [
          { position: 1, name: "Winterfold", url: expect.stringMatching(/\/game\/257077$/) },
        ],
      },
    });
  });
});
