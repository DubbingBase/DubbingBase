import { test, expect } from "@playwright/test";
import { setupMockApi, waitForVueHydration } from "./helpers/mock-api";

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
    await Promise.all([
      page.waitForURL(/\/search(?:\?|$)/, { timeout: 5000 }),
      page.getByTestId("header-search-trigger").click(),
    ]);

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

  test("rejects invalid homepage queries and submits a valid search on Enter", async ({ page }) => {
    await setupMockApi(page);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);
    const homepageUrl = page.url();
    const homeSearchInput = page.getByTestId("home-search-input");
    const submitButton = page.getByTestId("home-search-submit");

    await page.getByTestId("home-search-type").focus();
    await page.keyboard.press("Tab");
    await expect(homeSearchInput).toBeFocused();
    await expect(submitButton).toBeDisabled();
    await homeSearchInput.fill("A");
    await expect(submitButton).toBeDisabled();
    await homeSearchInput.press("Enter");
    await expect(page).toHaveURL(homepageUrl);

    await homeSearchInput.fill("   ");
    await expect(submitButton).toBeDisabled();
    await homeSearchInput.press("Enter");
    await expect(page).toHaveURL(homepageUrl);

    await homeSearchInput.fill("  Raiders  ");
    await expect(submitButton).toBeEnabled();
    await Promise.all([
      page.waitForURL(/\/search\?q=Raiders&type=movie$/, { timeout: 10000 }),
      homeSearchInput.press("Enter"),
    ]);

    await waitForVueHydration(page);
    const searchInput = page.getByTestId("search-input");
    await expect(searchInput).toHaveValue("Raiders");
    await expect(page.getByRole("option", { name: /Raiders of the Lost Ark/ })).toBeVisible({
      timeout: 10000,
    });
  });

  test("preserves the selected locale when submitting homepage search", async ({ page }) => {
    await setupMockApi(page);
    await page.context().addCookies([
      {
        name: "user_lang",
        value: "fr",
        url: "http://localhost:3050",
      },
    ]);
    await page.goto("/fr/search", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);
    await page.locator("header a").first().click();
    await expect(page).toHaveURL(/\/fr$/);

    await page.getByTestId("home-search-input").fill("Raiders");
    const submitButton = page.getByTestId("home-search-submit");
    await expect(submitButton).toBeEnabled();
    await Promise.all([
      page.waitForURL(/\/fr\/search\?q=Raiders&type=movie$/, { timeout: 10000 }),
      submitButton.click(),
    ]);
    await waitForVueHydration(page);
    await expect(page.getByTestId("search-input")).toHaveValue("Raiders");
  });

  test("gives mobile typing room and keeps the selected category visible on arrival", async ({
    page,
  }) => {
    await setupMockApi(page);
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);

    const form = page.getByTestId("home-search-form");
    const input = page.getByTestId("home-search-input");
    const submit = page.getByTestId("home-search-submit");
    const category = page.getByTestId("home-search-mobile-type");
    const verticalCenter = (element: HTMLElement) => {
      const { top, height } = element.getBoundingClientRect();
      return top + height / 2;
    };
    expect(
      await input.evaluate((element) => element.getBoundingClientRect().width),
    ).toBeGreaterThanOrEqual(280);
    expect(await category.evaluate(verticalCenter)).toBeGreaterThan(
      await input.evaluate(verticalCenter),
    );
    expect(await submit.evaluate(verticalCenter)).toBe(await category.evaluate(verticalCenter));
    await expect(category).toHaveText("Movies");
    expect(await submit.evaluate((element) => element.clientHeight)).toBeGreaterThanOrEqual(44);
    expect(await form.evaluate((element) => element.getBoundingClientRect().bottom)).toBeLessThan(
      480,
    );

    await expect(category).toHaveAccessibleName("Media type, Movies");
    await input.focus();
    await page.keyboard.press("Tab");
    await expect(category).toBeFocused();
    await category.click();
    await page.getByRole("button", { name: "Audiobooks", exact: true }).click();
    await expect(category).toHaveAccessibleName("Media type, Audiobooks");
    await input.fill("Dune");
    await submit.click();

    const resultsInput = page.getByTestId("search-input");
    await expect(resultsInput).toHaveValue("Dune");
    await expect(resultsInput).not.toBeFocused();
    await expect(page.getByRole("option", { name: /Dune.*Audiobooks/ })).toBeVisible();
    const selected = page.getByRole("button", { name: "Audiobooks", exact: true });
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(() =>
        selected.evaluate((button) => {
          const rail = button.parentElement?.getBoundingClientRect();
          const chip = button.getBoundingClientRect();
          return rail !== undefined && chip.left >= rail.left - 1 && chip.right <= rail.right + 1;
        }),
      )
      .toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });

  test("navigates from keyboard shortcuts and focuses the input", async ({ page }) => {
    await setupMockApi(page);
    for (const shortcut of ["/", "Control+k"]) {
      await page.goto("/movie/85", { waitUntil: "domcontentloaded" });
      await waitForVueHydration(page);
      await page.keyboard.press(shortcut);
      await expect(page).toHaveURL(/\/search(?:\?|$)/);
      await expect(page.getByTestId("search-input")).toBeFocused();
    }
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
          body: JSON.stringify({ results: previousResults, cached: [] }),
        });
      }

      await pendingSearch;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          results: [{ id: 501, title: "Alpine", media_type: "movie" }],
          cached: [],
        }),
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
      searchStatus: (_query, attempt) => (attempt === 0 ? 503 : undefined),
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

  test("navigates to a voice actor page when selecting a result", async ({ page }) => {
    await setupMockApi(page);
    await page.goto("/search?q=Richard");
    await waitForVueHydration(page);

    const resultItem = page.getByRole("option", {
      name: /Richard Darbois/,
    });
    await expect(resultItem).toBeVisible({ timeout: 10000 });
    await Promise.all([page.waitForURL(/\/voice-actor\/1/, { timeout: 5000 }), resultItem.click()]);
    await expect(page.getByRole("heading", { name: "Richard Darbois" })).toBeVisible({
      timeout: 10000,
    });
  });
});
