import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import Movies from "../../../src/pages/movies.vue";
import { readJsonLd } from "../read-json-ld";

enableAutoUnmount(afterEach);

registerEndpoint("/api/trending/movies", () => ({
  results: [
    { id: 438631, title: "Dune", poster_path: "/dune.jpg" },
    { id: 1, title: "", poster_path: null },
    { id: 2, title: "Alien", poster_path: null },
  ],
}));

describe("movies listing", () => {
  it("describes the rendered cards as the ItemList of its CollectionPage", async () => {
    const page = await mountSuspended(Movies, { route: "/movies" });
    await vi.waitFor(() => expect(page.text()).toContain("Dune"), { timeout: 5000 });

    const nodes = await readJsonLd();
    const collection = nodes.find((node) => node["@type"] === "CollectionPage");

    expect(collection).toMatchObject({
      inLanguage: "en-US",
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: 2,
        itemListElement: [
          { position: 1, name: "Dune", url: expect.stringMatching(/\/movie\/438631$/) },
          { position: 2, name: "Alien", url: expect.stringMatching(/\/movie\/2$/) },
        ],
      },
    });
    expect(nodes.find((node) => node["@type"] === "BreadcrumbList")).toMatchObject({
      itemListElement: [{ name: "Home" }, { name: "Movies" }],
    });
  });
});
