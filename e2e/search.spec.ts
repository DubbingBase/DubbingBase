import { test, expect, type Page } from "@playwright/test";
import { setupMockApi, waitForVueHydration } from "./helpers/mock-api";

const openHomepage = async (page: Page, searchPath = "/search") => {
  await page.goto(searchPath, { waitUntil: "commit" });
  await waitForVueHydration(page);
  await expect(page.getByTestId("search-input")).toBeVisible({
    timeout: 15000,
  });
  await Promise.all([
    page.waitForURL((url) => url.pathname === "/" || url.pathname === "/fr"),
    page.locator("header a").first().click(),
  ]);
  await waitForVueHydration(page);
  await expect(page.getByTestId("home-search-input")).toBeVisible({
    timeout: 15000,
  });
};

test.describe("Global Search Page", () => {
  test.beforeEach(async () => {
    test.setTimeout(120000);
  });

  test("opens from the header and searches for mixed results", async ({ page }) => {
    const api = await setupMockApi(page);
    await page.goto("/movie/85");
    await expect(page.getByRole("heading", { name: "Raiders of the Lost Ark" })).toBeVisible({
      timeout: 15000,
    });

    await waitForVueHydration(page);
    await page.getByTestId("header-search-trigger").click();
    await expect(page).toHaveURL(/\/search$/);
    await waitForVueHydration(page);

    const searchInput = page.getByTestId("search-input");
    await expect(searchInput).toBeVisible();
    await expect(searchInput).toBeFocused();

    const searchUrl = page.waitForURL(/\/search\?q=Richard/, {
      timeout: 5000,
    });
    await searchInput.fill("Richard");
    await searchUrl;
    await expect(page.getByRole("option", { name: /Richard Darbois/ })).toBeVisible({
      timeout: 5000,
    });

    api.expectNoErrors();
  });

  test("opens the first result on Enter without preselecting it", async ({ page }) => {
    await setupMockApi(page);
    await page.goto("/search");
    await waitForVueHydration(page);

    const input = page.getByTestId("search-input");
    await input.fill("Richard");
    const firstResult = page.getByRole("option").first();
    await expect(firstResult).toBeVisible({ timeout: 10000 });
    await expect(firstResult).toHaveAttribute("aria-selected", "false");
    expect(await input.getAttribute("aria-activedescendant")).toBeNull();

    await input.press("Enter");
    await expect(page).toHaveURL(/\/voice-actor\/1/);
  });

  test("submits the homepage search on Enter and shows results", async ({ page }) => {
    await setupMockApi(page);
    await openHomepage(page);

    const homeSearchInput = page.getByTestId("home-search-input");
    await homeSearchInput.fill("  Richard  ");
    const submitButton = page.getByTestId("home-search-submit");
    await expect(submitButton).toBeEnabled();
    await Promise.all([
      page.waitForURL(/\/search\?q=Richard&type=movie$/, { timeout: 10000 }),
      homeSearchInput.press("Enter"),
    ]);

    await waitForVueHydration(page);
    const searchInput = page.getByTestId("search-input");
    await expect(searchInput).toHaveValue("Richard");
    await expect(page.getByRole("option", { name: /Raiders of the Lost Ark/ })).toBeVisible({
      timeout: 10000,
    });
  });

  test("submits the homepage search from its button", async ({ page }) => {
    await setupMockApi(page);
    await openHomepage(page);

    await page.getByTestId("home-search-input").fill("Richard");
    const submitButton = page.getByTestId("home-search-submit");
    await expect(submitButton).toBeEnabled();
    await Promise.all([
      page.waitForURL(/\/search\?q=Richard&type=movie$/, { timeout: 10000 }),
      submitButton.click(),
    ]);
    await waitForVueHydration(page);
    await expect(page.getByTestId("search-input")).toHaveValue("Richard");
  });

  test("keeps invalid homepage queries on the homepage", async ({ page }) => {
    await setupMockApi(page);
    await openHomepage(page);
    const homepageUrl = page.url();

    const homeSearchInput = page.getByTestId("home-search-input");
    const submitButton = page.getByTestId("home-search-submit");

    await expect(submitButton).toBeDisabled();
    await homeSearchInput.fill("A");
    await expect(submitButton).toBeDisabled();
    await homeSearchInput.press("Enter");
    await expect(page).toHaveURL(homepageUrl);

    await homeSearchInput.fill("   ");
    await expect(submitButton).toBeDisabled();
    await homeSearchInput.press("Enter");
    await expect(page).toHaveURL(homepageUrl);
  });

  test("preserves the selected locale when submitting homepage search", async ({
    page,
    baseURL,
  }) => {
    await setupMockApi(page);
    await page.context().addCookies([
      {
        name: "user_lang",
        value: "fr",
        url: baseURL,
      },
    ]);
    await openHomepage(page, "/fr/search");

    await page.getByTestId("home-search-input").fill("Richard");
    const submitButton = page.getByTestId("home-search-submit");
    await expect(submitButton).toBeEnabled();
    await Promise.all([
      page.waitForURL(/\/fr\/search\?q=Richard&type=movie$/, { timeout: 10000 }),
      submitButton.click(),
    ]);
    await waitForVueHydration(page);
    await expect(page.getByTestId("search-input")).toHaveValue("Richard");
  });

  test("navigates from keyboard shortcuts and focuses the input", async ({ page }) => {
    await setupMockApi(page);
    await page.goto("/movie/85");
    await waitForVueHydration(page);
    await expect(page.getByRole("heading", { name: "Raiders of the Lost Ark" })).toBeVisible({
      timeout: 15000,
    });
    await Promise.all([
      page.waitForURL(/\/search(?:\?|$)/, { timeout: 5000 }),
      page.keyboard.press("/"),
    ]);
    await waitForVueHydration(page);
    await expect(page.getByTestId("search-input")).toBeFocused();

    await page.goto("/movie/85");
    await waitForVueHydration(page);
    await Promise.all([
      page.waitForURL(/\/search(?:\?|$)/, { timeout: 5000 }),
      page.keyboard.press("Control+k"),
    ]);
    await waitForVueHydration(page);
    await expect(page.getByTestId("search-input")).toBeFocused();
  });

  test("does not select stale results while a new search is loading", async ({ page }) => {
    await setupMockApi(page);

    const previousResults = [
      {
        id: 1,
        firstname: "Richard",
        lastname: "Darbois",
        voice_actor_name: "Richard Darbois",
        media_type: "voice_actor",
      },
      {
        id: 85,
        title: "Raiders of the Lost Ark",
        media_type: "movie",
      },
    ];
    let releasePendingSearch: () => void = () => {};
    const pendingSearch = new Promise<void>((resolve) => {
      releasePendingSearch = resolve;
    });

    await page.route("**/api/search**", async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("query") !== "Al") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(previousResults),
        });
      }

      await pendingSearch;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: 501,
            title: "Alpine",
            media_type: "movie",
          },
        ]),
      });
    });

    await page.goto("/search?q=Richard");
    await waitForVueHydration(page);
    await expect(page.getByRole("option", { name: /Richard Darbois/ })).toBeVisible({
      timeout: 10000,
    });

    const searchInput = page.getByTestId("search-input");
    const newSearchRequest = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.pathname === "/api/search" && url.searchParams.get("query") === "Al";
    });

    await searchInput.fill("Al");
    try {
      await newSearchRequest;
      await expect(page.getByRole("status")).toContainText("Searching");
      await searchInput.press("ArrowDown");
      await searchInput.press("Enter");
      await expect(page).toHaveURL(/\/search\?q=Al$/);
    } finally {
      releasePendingSearch();
    }

    await expect(page.getByRole("option", { name: /Alpine/ })).toBeVisible({
      timeout: 10000,
    });
  });

  test("shows a retryable error and keeps search controls usable on narrow screens", async ({
    page,
  }) => {
    await setupMockApi(page, {
      searchResults: [{ id: 42, media_type: "movie", title: "Example Result" }],
      searchStatus: (_query, attempt) => (attempt < 2 ? 503 : undefined),
    });

    await page.setViewportSize({ width: 375, height: 720 });
    await page.goto("/search");
    await waitForVueHydration(page);
    await page.getByTestId("search-input").fill("Example");

    await expect(page.getByRole("alert")).toContainText("Search failed", { timeout: 10000 });
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("option", { name: /Example Result/ })).toBeVisible({
      timeout: 10000,
    });

    const filters = page.getByRole("group", { name: "Filter" });
    await expect(filters).toBeVisible();
    expect(await filters.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await filters.getByRole("button", { name: /Toys/ }).scrollIntoViewIfNeeded();
    await expect(filters.getByRole("button", { name: /Toys/ })).toBeVisible();
  });

  test("restores the search on Back without fetching it again", async ({ page }) => {
    let searchRequests = 0;
    await setupMockApi(page, {
      searchResults: [
        { id: 85, title: "Raiders of the Lost Ark", media_type: "movie" },
        ...Array.from({ length: 20 }, (_, index) => ({
          id: index + 100,
          voice_actor_name: `Voice actor ${index}`,
          media_type: "voice_actor",
        })),
        { id: 1, voice_actor_name: "Richard Darbois", media_type: "voice_actor" },
      ],
      searchStatus: () => {
        searchRequests += 1;
        return 200;
      },
    });
    await page.goto("/search?q=Richard");
    await waitForVueHydration(page);

    const filter = page.getByRole("button", { name: "Voice Actor", exact: true });
    const resultItem = page.getByRole("option", { name: /Richard Darbois/ });
    await expect(resultItem).toBeVisible();
    await filter.click();
    await expect(page.getByRole("option")).toHaveCount(21);
    await expect(page).toHaveURL(/\/search\?q=Richard&type=voice_actor$/);
    const searchInput = page.getByTestId("search-input");
    await searchInput.press("ArrowDown");
    const selection = await searchInput.getAttribute("aria-activedescendant");
    expect(selection).toBeTruthy();
    await resultItem.scrollIntoViewIfNeeded();
    const scrollY = await page.evaluate(() => window.scrollY);
    expect(scrollY).toBeGreaterThan(0);

    await resultItem.click();
    await expect(page).toHaveURL(/\/voice-actor\/1/);
    await expect(page.getByRole("heading", { name: "Richard Darbois" })).toBeVisible();

    expect(await page.goBack()).toBeNull();
    await expect(page).toHaveURL(/\/search\?q=Richard&type=voice_actor$/);
    await expect(searchInput).toHaveValue("Richard");
    await expect(searchInput).toHaveAttribute("aria-activedescendant", selection ?? "");
    await expect(filter).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("option")).toHaveCount(21);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollY);
    expect(searchRequests).toBe(1);
  });
});
