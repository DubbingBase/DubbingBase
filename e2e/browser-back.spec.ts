import { expect, test } from "@playwright/test";
import { setupMockApi, waitForVueHydration } from "./helpers/mock-api";

test.beforeEach(async ({ page }) => {
  test.setTimeout(120000);
  await setupMockApi(page);
});

test("Back restores the homepage search draft and carousel position", async ({ page }) => {
  await page.route("**/api/trending/movies?**", (route) => route.continue());
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/search", { waitUntil: "domcontentloaded" });
  await waitForVueHydration(page);
  await page.locator("header a").first().click();
  await expect(page).toHaveURL(/\/$/);

  const search = page.getByTestId("home-search-input");
  await search.fill("Indiana Jones");
  const rail = page.locator("#home-movies");
  const movie = rail.locator("a[href='/movie/601']");
  await movie.scrollIntoViewIfNeeded({ timeout: 15000 });
  const scrollLeft = await rail.evaluate((element) => element.scrollLeft);
  expect(scrollLeft).toBeGreaterThan(0);

  await movie.click();
  await expect(page).toHaveURL(/\/movie\/601$/);
  expect(await page.goBack()).toBeNull();

  await expect(search).toHaveValue("Indiana Jones");
  await expect.poll(() => rail.evaluate((element) => element.scrollLeft)).toBe(scrollLeft);
});

test("Back restores an actor's filtered filmography", async ({ page }) => {
  await page.route("**/api/actor/999?**", (route) => route.continue());
  await page.goto("/actor/999");
  await waitForVueHydration(page);
  const filter = page.getByPlaceholder("Search actors...");
  const filmography = page.locator("main a[href^='/movie/']");
  await expect(filmography).toHaveCount(12);
  await filter.fill("Actor film 0");
  await expect(filmography).toHaveCount(1);

  await filmography.click();
  await expect(page).toHaveURL(/\/movie\/9000$/);
  expect(await page.goBack()).toBeNull();

  await expect(page).toHaveURL(/\/actor\/999$/);
  await expect(filter).toHaveValue("Actor film 0");
  await expect(filmography).toHaveCount(1);
});

test("Back restores the show cast filter after returning through a season", async ({ page }) => {
  await page.goto("/show/1396", { waitUntil: "domcontentloaded" });
  await waitForVueHydration(page);
  const castFilter = page.locator('main input[type="search"]');
  await castFilter.fill("Walter");
  await page.locator("main a[href^='/show/1396/season/1']").first().click();
  await expect(page).toHaveURL(/\/show\/1396\/season\/1(?:\?|$)/);
  await page.getByTestId("header-search-trigger").click();
  await expect(page).toHaveURL(/\/search$/);

  expect(await page.goBack()).toBeNull();
  await expect(page).toHaveURL(/\/show\/1396\/season\/1(?:\?|$)/);
  await expect(page).toHaveTitle(/Breaking Bad.*Season 1/);
  expect(await page.goBack()).toBeNull();
  await expect(page).toHaveURL(/\/show\/1396$/);
  await expect(castFilter).toHaveValue("Walter");
});
