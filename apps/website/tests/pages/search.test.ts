import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import type { SearchResult } from "@app/shared-logic";
import { enableAutoUnmount } from "@vue/test-utils";
import { getQuery } from "h3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SearchFilters from "../../src/components/SearchFilters.vue";
import SearchPage from "../../src/pages/search.vue";

enableAutoUnmount(afterEach);

const requests = vi.fn();
const movies: SearchResult[] = [
  { id: 20, media_type: "movie", title: "First movie" },
  { id: 30, media_type: "movie", title: "Second movie" },
];
beforeEach(() => {
  requests.mockClear();
});

registerEndpoint("/api/search", (event) => {
  const { query, type } = getQuery(event);
  requests(query, type);
  const games = [{ id: 2, media_type: "video_game", name: "The Witcher game" }];
  if (type === "tv") {
    const cached = [];
    if (query === "Witcher") cached.push({ type: "video_game", maxAgeMs: 900_000, results: games });
    if (query === "Two movies") cached.push({ type: "movie", maxAgeMs: 900_000, results: movies });
    return {
      results: [{ id: 1, media_type: "tv", name: "The Witcher TV series" }],
      cached,
    };
  }
  if (type === "movie") return { results: movies, cached: [] };
  if (type === "video_game") {
    return { results: games, cached: [] };
  }
  if (query === "Partial") return { results: movies, cached: [], timedOut: true };
  return { results: [], cached: [] };
});

it("shows completed All results and tells the user how to search a slow category", async () => {
  const page = await mountSuspended(SearchPage, { route: "/search?q=Partial" });
  await vi.waitFor(() => expect(page.text()).toContain("First movie"));
  expect(page.text()).toContain("Some sources took too long");
});

it("switches to preloaded movies without requesting them", async () => {
  const page = await mountSuspended(SearchPage, { route: "/search?q=Two+movies&type=tv" });
  await vi.waitFor(() => expect(page.text()).toContain("The Witcher TV series"));

  page.getComponent(SearchFilters).vm.$emit("update:modelValue", "movie");
  await vi.waitFor(() => expect(page.text()).toContain("First movie"));
  const rows = page.findAll('[role="option"]');
  expect(rows[0]?.text()).toContain("First movie");
  expect(rows[1]?.text()).toContain("Second movie");
  expect(requests.mock.calls).toEqual([["Two movies", "tv"]]);
});

it("switches to preloaded games without requesting them", async () => {
  const page = await mountSuspended(SearchPage, { route: "/search?q=Witcher&type=tv" });
  await vi.waitFor(() => expect(page.text()).toContain("The Witcher TV series"));
  expect(page.text()).not.toContain("The Witcher game");

  page.getComponent(SearchFilters).vm.$emit("update:modelValue", "video_game");
  await vi.waitFor(() => expect(page.text()).toContain("The Witcher game"));
  expect(requests.mock.calls).toEqual([["Witcher", "tv"]]);
});

it("searches the category from the URL, then fetches the new category directly", async () => {
  const page = await mountSuspended(SearchPage, { route: "/search?q=The+Witcher&type=tv" });

  await vi.waitFor(() => expect(page.text()).toContain("The Witcher TV series"));
  expect(requests.mock.calls).toEqual([["The Witcher", "tv"]]);

  page.getComponent(SearchFilters).vm.$emit("update:modelValue", "video_game");

  await vi.waitFor(() => expect(page.text()).toContain("The Witcher game"));
  expect(page.text()).not.toContain("The Witcher TV series");
  expect(requests.mock.calls).toEqual([
    ["The Witcher", "tv"],
    ["The Witcher", "video_game"],
  ]);
  await vi.waitFor(() => expect(page.vm.$router.currentRoute.value.query.type).toBe("video_game"));
});
