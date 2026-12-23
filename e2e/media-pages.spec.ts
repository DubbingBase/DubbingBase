import { test, expect, type Page } from "@playwright/test";
import {
  mockEpisodePageResponse,
  mockSeasonPageResponse,
  setupMockApi,
  waitForVueHydration,
} from "./helpers/mock-api";
import { MOCK_EPISODE, MOCK_MOVIE, MOCK_SEASON, MOCK_SHOW } from "./fixtures/mock-data";
import { MEDIA_CAST_PAGE_SIZE as CAST_PAGE_SIZE } from "../apps/website/src/utils/media-cast";

declare global {
  interface HTMLElement {
    __vue_app__?: {
      config: {
        globalProperties: {
          $router?: { push: (path: string) => Promise<unknown> };
        };
      };
    };
  }
}

async function navigateClientSide(page: Page, path: string) {
  await page.waitForFunction(() => {
    return Boolean(document.getElementById("__nuxt")?.__vue_app__?.config.globalProperties.$router);
  });
  await page.evaluate(async (nextPath) => {
    const router = document.getElementById("__nuxt")?.__vue_app__?.config.globalProperties.$router;
    if (!router) throw new Error("Nuxt router is not available after hydration");
    await router.push(nextPath);
  }, path);
}

async function waitForBrowserPaint(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

function getAttribute(tag: string, name: string): string {
  return tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] || "";
}

const QUEBEC_PROJECT_ID = 22066;

function largerQuebecDub<
  Project extends {
    id: number;
    language: string;
    studio_data: { name: string };
    project_companies: { company: { name: string } }[];
    works: { id: number }[];
  },
>(france: Project): Project {
  const quebec = structuredClone(france);
  quebec.id = QUEBEC_PROJECT_ID;
  quebec.language = "fr-CA";
  quebec.studio_data.name = "Studio test Québec";
  quebec.project_companies[0].company.name = "Studio test Québec";
  quebec.works.push({ ...quebec.works[0], id: 220660 });
  return quebec;
}

test.describe("Media Detail Pages", () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(60000);
    await setupMockApi(page);
  });

  test("renders Movie detail page with dubbing cast", async ({ page }) => {
    const api = await setupMockApi(page);
    const response = await page.goto("/movie/85", { waitUntil: "domcontentloaded" });
    const html = (await response?.text()) ?? "";
    const images = html.match(/<img\b[^>]*>/g) ?? [];
    const backdrop = images.find((tag) => getAttribute(tag, "alt") === "Backdrop") ?? "";
    const poster =
      images.find((tag) => getAttribute(tag, "alt") === "Raiders of the Lost Ark") ?? "";

    // The browser can choose and start loading the hero images before hydration.
    expect(getAttribute(backdrop, "srcset")).toContain("/w780/raiders_bg.jpg 780w");
    expect(getAttribute(backdrop, "fetchpriority")).toBe("high");
    expect(getAttribute(backdrop, "loading")).not.toBe("lazy");
    expect(
      (html.match(/<link\b[^>]*>/g) ?? []).some(
        (tag) =>
          getAttribute(tag, "rel") === "preload" &&
          getAttribute(tag, "href").endsWith("/original/raiders_bg.jpg"),
      ),
    ).toBe(false);
    expect(getAttribute(poster, "srcset")).toContain("/w185/raiders.jpg 185w");
    expect(getAttribute(poster, "width")).toBe("192");
    expect(getAttribute(poster, "height")).toBe("288");

    // Verify title and synopsis
    await expect(page.getByRole("heading", { name: "Raiders of the Lost Ark" })).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator("body")).toContainText("Indiana Jones");
    await expect(page.locator("body")).toContainText("Richard Darbois");

    // Verify link to voice actor works
    const vaLink = page.locator("a[href*='/voice-actor/1']").first();
    await expect(vaLink).toBeVisible({ timeout: 5000 });

    api.expectNoErrors();
  });

  test("defaults French film and series pages to the France dub, preserving explicit Québec selection", async ({
    page,
  }) => {
    const movie = structuredClone(MOCK_MOVIE);
    const show = structuredClone(MOCK_SHOW);
    movie.dubbingProjects.push(largerQuebecDub(movie.dubbingProjects[0]));
    show.dubbingProjects.push(largerQuebecDub(show.dubbingProjects[0]));

    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);
    await setupMockApi(page, { movie, show });

    for (const path of ["/fr/movie/85", "/fr/show/1396"]) {
      await navigateClientSide(page, path);
      await expect(page.getByText("Dubbing Brothers", { exact: true })).toBeVisible();
      await expect(page.getByText("Studio test Québec", { exact: true })).toHaveCount(0);

      await navigateClientSide(page, `${path}?dub=${QUEBEC_PROJECT_ID}`);
      await expect(page.getByText("Studio test Québec", { exact: true })).toBeVisible();
    }
  });

  test("suggests the browser's regional dub without rewriting the URL or head, and remembers clicks", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "languages", { value: ["fr-CA", "fr"] });
    });

    const movie = structuredClone(MOCK_MOVIE);
    const quebecMovieDub = largerQuebecDub(movie.dubbingProjects[0]);
    movie.dubbingProjects.push(quebecMovieDub);
    const show = structuredClone(MOCK_SHOW);
    show.dubbingProjects.push(largerQuebecDub(show.dubbingProjects[0]));

    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);
    await setupMockApi(page, { movie, show });

    const filmPath = "/fr/movie/85";
    const showPath = "/fr/show/1396";
    const france = page.getByText("Dubbing Brothers", { exact: true });
    const quebec = page.getByText("Studio test Québec", { exact: true });
    const savedRegion = () => page.evaluate(() => localStorage.getItem("dubbingbase-french-dub"));
    const description = page.locator('meta[name="description"]');
    const franceTab = page.locator(`a[href="${filmPath}?dub=8501"]`);

    await navigateClientSide(page, `${filmPath}?dub=8501`);
    await expect(france).toBeVisible();
    expect(await savedRegion()).toBeNull();
    const publicTitle = await page.title();
    const publicDescription = (await description.getAttribute("content")) ?? "";

    await navigateClientSide(page, filmPath);
    await expect(quebec).toBeVisible();
    await expect(page).toHaveURL(/\/fr\/movie\/85$/);
    await expect(page).toHaveTitle(publicTitle);
    await expect(description).toHaveAttribute("content", publicDescription);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://dubbingbase.com/fr/movie/85",
    );
    expect(await savedRegion()).toBeNull();

    await franceTab.click();
    await expect(france).toBeVisible();
    expect(await savedRegion()).toBe("fr-fr");
    await navigateClientSide(page, `${showPath}?dub=${QUEBEC_PROJECT_ID}`);
    await expect(quebec).toBeVisible();
    expect(await savedRegion()).toBe("fr-fr");

    await navigateClientSide(page, showPath);
    await expect(france).toBeVisible();
    await expect(page).toHaveURL(/\/fr\/show\/1396$/);

    await setupMockApi(page, { movie: { ...movie, dubbingProjects: [quebecMovieDub] }, show });
    await navigateClientSide(page, "/fr/movie/671");
    await expect(quebec).toBeVisible();
    expect(await savedRegion()).toBe("fr-fr");
  });

  test("shows original cast separately from a real same-language dub", async ({
    page,
  }, testInfo) => {
    await page.goto("/movie/85", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);

    await page.getByRole("link", { name: /Original version/ }).click();
    await expect(page).toHaveURL(/\/movie\/85\?dub=original/);
    await expect(page.getByText("Original audio", { exact: true })).toBeVisible();
    await expect(page.getByText("Harrison Ford", { exact: true })).toHaveCount(2);
    await expect(page.getByText("Richard Darbois", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Karen Allen", { exact: true })).toHaveCount(2);
    await expect(page.getByText("Not specified", { exact: true })).toHaveCount(0);
    await expect(page.locator('img[src*="karen_allen.jpg"]')).toHaveCount(0);
    await testInfo.attach("original-version-movie", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page.goto("/movie/85?dub=8501", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Voice actor", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Richard Darbois", { exact: true })).toBeVisible();
    await expect(page.getByText("Original audio", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Not specified", { exact: true }).first()).toBeVisible();
  });

  test("does not select a real dub when the original version is unavailable", async ({ page }) => {
    const movie = structuredClone(MOCK_MOVIE);
    movie.movie.original_language = "";
    await setupMockApi(page, { movie });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);
    await navigateClientSide(page, "/movie/85");
    await expect(page.getByRole("heading", { name: "Raiders of the Lost Ark" })).toBeVisible();
    await expect(page.locator('a[href*="/voice-actor/1"]').first()).toBeVisible();

    await navigateClientSide(page, "/movie/85?dub=original");
    await expect(page).toHaveURL(/\/movie\/85\?dub=original/);
    await expect(page.getByRole("link", { name: /Original version/ })).toHaveCount(0);
    await expect(page.getByText("Dubbing Brothers", { exact: true })).toHaveCount(0);
  });

  test("refetches movie data when browser back returns to the detail page", async ({ page }) => {
    await setupMockApi(page);
    const freshMovie = structuredClone(MOCK_MOVIE);
    freshMovie.movie.title = "Raiders of the Lost Ark (Updated)";
    let movieRequests = 0;

    await page.route("**/api/movie/85**", async (route) => {
      movieRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(freshMovie),
      });
    });

    await page.goto("/movie/85", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);
    await expect(page.getByRole("heading", { name: "Raiders of the Lost Ark" })).toBeVisible();

    await page.locator('a[href*="/voice-actor/1"]').first().click();
    await expect(page).toHaveURL(/\/voice-actor\/1/);
    await page.goBack();

    await expect.poll(() => movieRequests).toBe(1);
    await expect(
      page.getByRole("heading", {
        name: "Raiders of the Lost Ark (Updated)",
      }),
    ).toBeVisible();
  });

  test("renders TV Show detail page with cast and seasons", async ({ page }) => {
    const api = await setupMockApi(page);
    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });

    // Verify title and series cast
    await expect(page.getByRole("heading", { name: "Breaking Bad" })).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator("body")).toContainText("Walter White");
    await expect(page.locator("body")).toContainText("Jean-Louis Faure");

    api.expectNoErrors();
  });

  test("keeps the cast page valid while navigating between shows", async ({ page }) => {
    const showB = structuredClone(MOCK_SHOW);
    showB.serie.id = 108978;
    showB.serie.name = "Fargo";
    showB.serie.title = "Fargo";
    showB.aggregateCredits.cast = [
      {
        ...showB.aggregateCredits.cast[0],
        id: 30000,
        name: "Fargo Lead",
        character: "Fargo Character",
        roles: [{ character: "Fargo Character" }],
      },
    ];
    const showBProject = structuredClone(showB.dubbingProjects[0]);
    showBProject.id = 10897801;
    showBProject.content_id = 108978;
    showBProject.works = [
      {
        ...showBProject.works[0],
        id: 108978001,
        actor_id: 30000,
        character_name: "Fargo Character",
      },
    ];
    showB.dubbingProjects = [showBProject];

    let releaseShowB = () => {};
    const showBGate = new Promise<void>((resolve) => {
      releaseShowB = resolve;
    });
    let markShowBStarted = () => {};
    const showBStarted = new Promise<void>((resolve) => {
      markShowBStarted = resolve;
    });
    let markShowBFinished = () => {};
    const showBFinished = new Promise<void>((resolve) => {
      markShowBFinished = resolve;
    });

    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);

    await page.route("**/api/show/**", async (route) => {
      const url = new URL(route.request().url());
      const isShowB = url.pathname.endsWith("/108978");
      if (isShowB) {
        markShowBStarted();
        await showBGate;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(showB),
      });
      if (isShowB) markShowBFinished();
    });

    await navigateClientSide(page, "/show/108978?castPage=2");
    await showBStarted;
    await expect(page).toHaveURL(/\/show\/108978\?castPage=2$/);

    releaseShowB();
    await showBFinished;
    await expect(page.getByText("Fargo Lead", { exact: true })).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Walter White");
    await expect(page).toHaveURL(/\/show\/108978\?castPage=2$/);
  });

  test("keeps locale navigation intact when its implicit default dub changes", async ({ page }) => {
    const show = structuredClone(MOCK_SHOW);
    show.serie.id = 108978;
    show.serie.name = "Default Dub Show";
    show.serie.title = "Default Dub Show";
    show.dubbingProjects[0].content_id = 108978;
    const englishProject = structuredClone(show.dubbingProjects[0]);
    englishProject.id = 10897802;
    englishProject.content_id = 108978;
    englishProject.language = "en-US";
    englishProject.works = Array.from({ length: CAST_PAGE_SIZE + 1 }, (_, index) => ({
      id: 1396100 + index,
      actor_id: null,
      voice_actor_id: 500 + index,
      character_name: `English default role ${index + 1}`,
      performance: "dialogues",
      voice_actor: {
        id: 500 + index,
        firstname: "English",
        lastname: `Voice Actor ${index + 1}`,
        profile_picture: null,
      },
      voice_actors: {
        id: 500 + index,
        firstname: "English",
        lastname: `Voice Actor ${index + 1}`,
        profile_picture: null,
      },
    }));
    show.dubbingProjects.push(englishProject);

    const frenchShow = structuredClone(show);
    frenchShow.serie.name = "Default Dub Show en français";
    frenchShow.serie.title = "Default Dub Show en français";

    let releaseFrenchShow = () => {};
    const frenchShowGate = new Promise<void>((resolve) => {
      releaseFrenchShow = resolve;
    });
    let markFrenchShowStarted = () => {};
    const frenchShowStarted = new Promise<void>((resolve) => {
      markFrenchShowStarted = resolve;
    });
    let markFrenchShowFinished = () => {};
    const frenchShowFinished = new Promise<void>((resolve) => {
      markFrenchShowFinished = resolve;
    });

    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);
    await page.route("**/api/show/**", async (route) => {
      const isFrench = route.request().headers()["accept-language"]?.startsWith("fr") ?? false;
      if (isFrench) {
        markFrenchShowStarted();
        await frenchShowGate;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(isFrench ? frenchShow : show),
      });
      if (isFrench) markFrenchShowFinished();
    });

    await navigateClientSide(page, "/show/108978");
    await expect(page.getByRole("heading", { name: "Default Dub Show" })).toBeVisible();
    await page.getByRole("button", { name: /Show more/i }).click();
    await expect(
      page.getByText(`English default role ${CAST_PAGE_SIZE + 1}`, { exact: true }).first(),
    ).toBeVisible();

    await page.locator('button[aria-label="Toggle language"]').click();
    await page.getByText("Français", { exact: true }).click();
    await frenchShowStarted;

    await expect(page.locator("html")).toHaveAttribute("lang", "fr-FR");
    await expect(page).toHaveURL(/\/fr\/show\/108978$/);

    releaseFrenchShow();
    await frenchShowFinished;
    await expect(page).toHaveURL(/\/fr\/show\/108978$/);
    await expect(page.getByRole("heading", { name: "Default Dub Show en français" })).toBeVisible();
    await expect(page.getByText("Jean-Louis Faure").first()).toBeVisible();
    await expect(
      page.getByText(`English default role ${CAST_PAGE_SIZE + 1}`, { exact: true }),
    ).toHaveCount(0);
    await expect(page.locator('nav[aria-label*="agination"]')).toHaveCount(0);
  });

  test("reveals a large cast progressively with Show more and searches across all roles", async ({
    page,
  }) => {
    const show = structuredClone(MOCK_SHOW);
    show.serie.id = 108978;
    show.serie.name = "Large Cast Show";
    show.serie.title = "Large Cast Show";
    // Only the generated roles count toward the batch size.
    show.aggregateCredits.cast = [];
    const project = structuredClone(show.dubbingProjects[0]);
    project.id = 10897803;
    project.content_id = 108978;
    project.language = "en-US";
    project.works = Array.from({ length: CAST_PAGE_SIZE + 1 }, (_, index) => ({
      id: 1396300 + index,
      actor_id: null,
      voice_actor_id: 700 + index,
      character_name: `Large cast role ${index + 1}`,
      performance: "dialogues",
      voice_actor: {
        id: 700 + index,
        firstname: "Large",
        lastname: `Cast ${index + 1}`,
        profile_picture: null,
      },
      voice_actors: {
        id: 700 + index,
        firstname: "Large",
        lastname: `Cast ${index + 1}`,
        profile_picture: null,
      },
    }));
    show.dubbingProjects = [project];

    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);
    await page.route("**/api/show/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(show),
      }),
    );
    await navigateClientSide(page, "/show/108978");
    await expect(page.getByRole("heading", { name: "Large Cast Show" })).toBeVisible();

    // A card repeats its role name (label and title text), so count distinct names.
    const roles = page.getByText(/^Large cast role \d+$/);
    const distinctRoles = async () => new Set(await roles.allTextContents()).size;
    await expect.poll(distinctRoles).toBe(CAST_PAGE_SIZE);
    await expect(page.locator('nav[aria-label*="agination"]')).toHaveCount(0);

    const searchInput = page.locator('input[type="search"]');
    await searchInput.fill(`Large cast role ${CAST_PAGE_SIZE + 1}`);
    await expect(page.getByText(`Large cast role ${CAST_PAGE_SIZE + 1}`).first()).toBeVisible();
    await searchInput.fill("");
    await expect.poll(distinctRoles).toBe(CAST_PAGE_SIZE);

    const showMoreButton = page.getByRole("button", { name: /Show more \(1 remaining\)/i });
    await showMoreButton.scrollIntoViewIfNeeded();
    await showMoreButton.click();
    await expect.poll(distinctRoles).toBe(CAST_PAGE_SIZE + 1);
    await expect(page.getByText(`Large cast role ${CAST_PAGE_SIZE + 1}`).first()).toBeVisible();
    await expect(showMoreButton).toHaveCount(0);
  });

  test("shows the first cast page for an out-of-range castPage query", async ({ page }) => {
    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);
    await navigateClientSide(page, "/show/1396?castPage=99");
    await expect(page).toHaveURL(/\/show\/1396\?castPage=99$/);

    await expect(page.getByText("Bryan Cranston").first()).toBeVisible();
    await expect(page.getByText("Aaron Paul").first()).toBeVisible();
    await expect(page).toHaveURL(/\/show\/1396\?castPage=99$/);
  });

  test("uses TMDB actor IDs and leaves unmatched cast works unlinked", async ({ page }) => {
    await setupMockApi(page);
    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });

    await expect(page.locator('a[href="/actor/17419"]').first()).toBeVisible();
    const unmatchedCard = page
      .getByText("Unlinked character", { exact: true })
      .locator("xpath=ancestor::div[contains(@class, 'theme-input')][1]");
    await expect(unmatchedCard).toBeVisible();
    await expect(unmatchedCard.locator('a[href*="/actor/"]')).toHaveCount(0);
    await expect(page.locator('a[href*="/actor/undefined"], a[href*="/actor/17419-"]')).toHaveCount(
      0,
    );
  });

  test("links movie and episode cast cards with TMDB actor IDs", async ({ page }) => {
    await setupMockApi(page);
    await page.goto("/movie/85", { waitUntil: "domcontentloaded" });
    await expect(page.locator('a[href="/actor/3"]').first()).toBeVisible();

    await page.goto("/show/1396/season/1/episode/1", {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator('a[href="/actor/17419"]').first()).toBeVisible();
    await expect(page.locator('a[href*="/actor/undefined"], a[href*="/actor/17419-"]')).toHaveCount(
      0,
    );
  });

  test("filters cast by full voice actor name on movie, show, and episode", async ({ page }) => {
    test.setTimeout(120000);
    const routes = [
      {
        path: "/movie/85",
        voiceActor: "Richard Darbois",
        actor: "Harrison Ford",
        absentActor: "Karen Allen",
      },
      {
        path: "/show/1396",
        voiceActor: "Jean-Louis Faure",
        actor: "Bryan Cranston",
        absentActor: "Aaron Paul",
      },
      {
        path: "/show/1396/season/1/episode/1",
        voiceActor: "Jean-Louis Faure",
        actor: "Bryan Cranston",
        absentActor: "Aaron Paul",
      },
    ];

    for (const route of routes) {
      await page.goto(route.path, { waitUntil: "domcontentloaded" });
      await waitForVueHydration(page);
      const castSection = page
        .getByRole("heading", { name: "Cast & crew" })
        .locator("xpath=ancestor::section[1]");
      const search = castSection.locator('input[type="search"]');
      await search.fill(route.voiceActor);
      await expect(castSection.getByText(route.actor, { exact: true })).toBeVisible();
      await expect(castSection.getByText(route.absentActor, { exact: true })).toHaveCount(0);
    }
  });

  test("exposes one JSON-LD type per route without leaking the show markup", async ({ page }) => {
    const jsonLdTypes = async (): Promise<string[]> =>
      page.locator('head script[type="application/ld+json"]').evaluateAll((nodes) =>
        nodes.flatMap((node) => {
          const parsed: unknown = JSON.parse(node.textContent ?? "null");
          const items = Array.isArray(parsed) ? parsed : [parsed];
          return items.flatMap((item) =>
            typeof item === "object" && item !== null && "@type" in item
              ? [String(item["@type"])]
              : [],
          );
        }),
      );

    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });
    await expect(page.locator('head script[type="application/ld+json"]')).toHaveCount(1);
    const seriesTypes = await jsonLdTypes();
    expect(seriesTypes).toContain("TVSeries");
    expect(seriesTypes).not.toContain("TVSeason");
    expect(seriesTypes).not.toContain("TVEpisode");

    await page.goto("/show/1396/season/1", { waitUntil: "domcontentloaded" });
    await expect(page.locator('head script[type="application/ld+json"]')).toHaveCount(1);
    const seasonTypes = await jsonLdTypes();
    expect(seasonTypes).toContain("TVSeason");
    expect(seasonTypes).not.toContain("TVSeries");
    expect(seasonTypes).not.toContain("TVEpisode");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      /show\/1396\/season\/1/,
    );

    await page.goto("/show/1396/season/1/episode/1", {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator('head script[type="application/ld+json"]')).toHaveCount(1);
    const episodeTypes = await jsonLdTypes();
    expect(episodeTypes).toContain("TVEpisode");
    expect(episodeTypes).not.toContain("TVSeries");
    expect(episodeTypes).not.toContain("TVSeason");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      /show\/1396\/season\/1\/episode\/1/,
    );
  });

  test("server-renders season and episode metadata for every supported locale", async ({
    page,
  }) => {
    test.setTimeout(120000);
    const locales = [
      { code: "en-US", prefix: "", seasonLabel: "Season 1" },
      { code: "fr-FR", prefix: "/fr", seasonLabel: "Saison 1" },
      { code: "es-ES", prefix: "/es", seasonLabel: "Temporada 1" },
      { code: "ja-JP", prefix: "/ja", seasonLabel: "シーズン 1" },
    ];

    for (const locale of locales) {
      await page.context().clearCookies();
      await page.context().addCookies([
        {
          name: "user_lang",
          value: locale.code.slice(0, 2).toLowerCase(),
          url: "http://localhost:3050",
          sameSite: "Lax",
        },
      ]);
      const localeCookie = await page.context().cookies("http://localhost:3050");
      expect(localeCookie.find((cookie) => cookie.name === "user_lang")?.value).toBe(
        locale.code.slice(0, 2).toLowerCase(),
      );

      for (const route of [
        {
          path: `${locale.prefix}/show/1396/season/1`,
          canonicalPath: "/show/1396/season/1",
          title: "Breaking Bad",
          titleParts: ["Breaking Bad", locale.seasonLabel],
        },
        {
          path: `${locale.prefix}/show/1396/season/1/episode/1`,
          canonicalPath: "/show/1396/season/1/episode/1",
          title: "Pilot",
          titleParts: [locale.seasonLabel, "Pilot"],
        },
      ]) {
        const response = await page.goto(route.path, {
          waitUntil: "domcontentloaded",
        });
        expect(response && new URL(response.url()).pathname).toBe(route.path);
        const html = response ? await response.text() : "";
        expect(html).not.toBe("");
        expect(html).toMatch(new RegExp(`<html\\b[^>]*\\blang="${locale.code}"`));

        const canonicalTags = html.match(/<link\b(?=[^>]*\brel="canonical")[^>]*>/g) || [];
        const ogUrlTags = html.match(/<meta\b(?=[^>]*\bproperty="og:url")[^>]*>/g) || [];
        expect(canonicalTags).toHaveLength(1);
        expect(ogUrlTags).toHaveLength(1);
        expect(getAttribute(canonicalTags[0], "href")).toBe(
          `https://dubbingbase.com${locale.prefix}${route.canonicalPath}`,
        );
        expect(getAttribute(ogUrlTags[0], "content")).toBe(
          `https://dubbingbase.com${locale.prefix}${route.canonicalPath}`,
        );
        const alternateTags =
          html.match(/<link\b(?=[^>]*\brel="alternate")(?=[^>]*\bhreflang="[^"]+")[^>]*>/g) || [];
        const supportedAlternates = [
          { code: "en-US", prefix: "" },
          { code: "fr-FR", prefix: "/fr" },
          { code: "es-ES", prefix: "/es" },
          { code: "ja-JP", prefix: "/ja" },
        ];
        for (const alternate of supportedAlternates) {
          const matchingTags = alternateTags.filter(
            (tag) => getAttribute(tag, "hreflang") === alternate.code,
          );
          expect(matchingTags).toHaveLength(1);
          const alternateUrl = new URL(getAttribute(matchingTags[0], "href"));
          expect(alternateUrl.origin).toBe("https://dubbingbase.com");
          expect(alternateUrl.pathname).toBe(`${alternate.prefix}${route.canonicalPath}`);
        }
        const titleTag = html.match(/<title>(.*?)<\/title>/s)?.[1] || "";
        for (const titlePart of route.titleParts) {
          expect(titleTag).toContain(titlePart);
        }
        expect(html).toContain(route.title);
        expect(html).not.toContain("Show 1396");
      }
    }
  });

  test("updates season locale and metadata after client-side locale navigation", async ({
    page,
  }) => {
    const frenchSeason = structuredClone(MOCK_SEASON);
    frenchSeason.serie.name = "Breaking Bad en français";
    let markFrenchSeasonRequested = () => {};
    const frenchSeasonRequested = new Promise<void>((resolve) => {
      markFrenchSeasonRequested = resolve;
    });

    await page.route("**/api/season?**", async (route) => {
      const acceptLanguage = route.request().headers()["accept-language"];
      const isFrench = acceptLanguage?.startsWith("fr") ?? false;
      if (isFrench) markFrenchSeasonRequested();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(isFrench ? frenchSeason : MOCK_SEASON),
      });
    });

    await page.goto("/show/1396/season/1", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => {
      return Boolean(document.getElementById("__nuxt")?.__vue_app__);
    });

    await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
    await expect(page).toHaveTitle(/Season 1/);

    await page.locator('button[aria-label="Toggle language"]').click();
    await page.getByText("Français", { exact: true }).click();

    await frenchSeasonRequested;
    await expect(page.locator("html")).toHaveAttribute("lang", "fr-FR");
    await expect(page).toHaveTitle(/Breaking Bad en français.*Saison 1/);
    await expect(page).toHaveURL(/\/fr\/show\/1396\/season\/1/);
    await expect
      .poll(() => page.evaluate(() => performance.getEntriesByType("navigation").length))
      .toBe(1);
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
    await expect(page.locator('meta[property="og:url"]')).toHaveCount(1);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://dubbingbase.com/fr/show/1396/season/1",
    );
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      "content",
      "https://dubbingbase.com/fr/show/1396/season/1",
    );
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", /Saison 1/);
    await expect(page.locator('link[rel="alternate"][hreflang="fr-FR"]')).toHaveCount(1);
  });

  test("hides stale show data while the next locale response is pending", async ({ page }) => {
    const frenchSeason = structuredClone(MOCK_SEASON);
    frenchSeason.serie.name = "Breaking Bad en français";
    let markFrenchSeasonRequested = () => {};
    const frenchSeasonRequested = new Promise<void>((resolve) => {
      markFrenchSeasonRequested = resolve;
    });
    let releaseFrenchSeason = () => {};
    const frenchSeasonGate = new Promise<void>((resolve) => {
      releaseFrenchSeason = resolve;
    });
    let markFrenchSeasonFinished = () => {};
    const frenchSeasonFinished = new Promise<void>((resolve) => {
      markFrenchSeasonFinished = resolve;
    });

    await page.route("**/api/season?**", async (route) => {
      const acceptLanguage = route.request().headers()["accept-language"];
      const isFrench = acceptLanguage?.startsWith("fr") ?? false;
      if (isFrench) {
        markFrenchSeasonRequested();
        await frenchSeasonGate;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(isFrench ? frenchSeason : MOCK_SEASON),
      });
      if (isFrench) markFrenchSeasonFinished();
    });

    await page.goto("/show/1396/season/1", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => {
      return Boolean(document.getElementById("__nuxt")?.__vue_app__);
    });
    await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
    await expect(page).toHaveTitle(/Breaking Bad.*Season 1/);

    await page.locator('button[aria-label="Toggle language"]').click();
    await page.getByText("Français", { exact: true }).click();

    await frenchSeasonRequested;
    await expect(page.locator("html")).toHaveAttribute("lang", "fr-FR");
    await expect(page.locator("body")).not.toContainText("Breaking Bad");
    await expect(page).not.toHaveTitle(/Breaking Bad/);
    await expect(page.locator('meta[property="og:title"]')).not.toHaveAttribute(
      "content",
      /Breaking Bad/,
    );

    releaseFrenchSeason();
    await frenchSeasonFinished;
    await expect(page).toHaveTitle(/Breaking Bad en français.*Saison 1/);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", /Saison 1/);
    await expect
      .poll(() => page.evaluate(() => performance.getEntriesByType("navigation").length))
      .toBe(1);
  });

  test("navigates show to season to episode and preserves the selected dub", async ({ page }) => {
    await setupMockApi(page);
    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });

    const seasonLink = page.locator('a[href*="/show/1396/season/1"]').first();
    await expect(seasonLink).toHaveAttribute("href", /dub=139601/);
    await seasonLink.click();
    await expect(page).toHaveURL(/\/show\/1396\/season\/1\?dub=139601/);
    await expect(page.getByText("Walter White begins a new chapter.")).toBeVisible();

    await page.getByRole("link", { name: /Pilot/ }).first().click();
    await expect(page).toHaveURL(/\/show\/1396\/season\/1\/episode\/1\?dub=139601/);
    await expect(page.locator("body")).toContainText(
      "Walter White starts cooking methamphetamine.",
    );
  });

  test("keeps the original version selected through TV season and episode casting", async ({
    page,
  }) => {
    const show = structuredClone(MOCK_SHOW);
    show.serie = { ...show.serie, original_language: "en" };
    const episode = structuredClone(MOCK_EPISODE);
    await setupMockApi(page, { show, episode });
    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });
    await waitForVueHydration(page);

    await page.getByRole("link", { name: /Original version/ }).click();
    await expect(page).toHaveURL(/\/show\/1396\?dub=original/);
    await page.locator('a[href*="/show/1396/season/1"]').first().click();
    await expect(page).toHaveURL(/\/show\/1396\/season\/1\?dub=original/);
    await page.getByRole("link", { name: /Pilot/ }).first().click();
    await expect(page).toHaveURL(/\/show\/1396\/season\/1\/episode\/1\?dub=original/);
    await expect(page.getByText("Original audio", { exact: true })).toBeVisible();
    await expect(page.getByText("Bryan Cranston", { exact: true })).toHaveCount(2);
    await expect(page.getByText("Jean-Louis Faure", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Not specified", { exact: true })).toHaveCount(0);
  });

  test("loads Specials from season zero", async ({ page }) => {
    await setupMockApi(page);
    await page.goto("/show/1396/season/0");
    await expect(page.locator("body")).toContainText("Specials");
    await expect(page.getByRole("heading", { name: "Episodes" })).toBeVisible();
  });

  test("lazy-loads and asynchronously decodes season episode thumbnails", async ({ page }) => {
    await setupMockApi(page);
    await page.goto("/show/1396/season/1");

    const episodeImage = page.locator('img[alt="Episode"]').first();
    await expect(episodeImage).toHaveAttribute("loading", "lazy");
    await expect(episodeImage).toHaveAttribute("decoding", "async");
  });

  test("updates season show data across A to B to A with out-of-order responses", async ({
    page,
  }) => {
    const seasonA = structuredClone(MOCK_SEASON);
    seasonA.season.name = "Breaking Bad Season One";
    const seasonB = structuredClone(MOCK_SEASON);
    seasonB.serie.id = 108978;
    seasonB.serie.name = "Fargo";
    seasonB.season.id = 108978;
    seasonB.season.season_number = 2;
    seasonB.season.name = "Fargo Season Two";

    let releaseSeasonA = () => {};
    const seasonAGate = new Promise<void>((resolve) => {
      releaseSeasonA = resolve;
    });
    let markSeasonAStarted = () => {};
    const seasonAStarted = new Promise<void>((resolve) => {
      markSeasonAStarted = resolve;
    });
    let markSeasonBFinished = () => {};
    const seasonBFinished = new Promise<void>((resolve) => {
      markSeasonBFinished = resolve;
    });
    let markSeasonAFinished = () => {};
    const seasonAFinished = new Promise<void>((resolve) => {
      markSeasonAFinished = resolve;
    });
    let releaseSeasonB = () => {};
    const seasonBGate = new Promise<void>((resolve) => {
      releaseSeasonB = resolve;
    });
    let markSeasonBStarted = () => {};
    const seasonBStarted = new Promise<void>((resolve) => {
      markSeasonBStarted = resolve;
    });
    let seasonARequests = 0;

    await page.route("**/api/season?**", async (route) => {
      const url = new URL(route.request().url());
      const showId = url.searchParams.get("id");
      const seasonNumber = url.searchParams.get("season_number");
      const data = showId === "108978" ? seasonB : seasonA;

      if (showId === "108978") {
        markSeasonBStarted();
        await seasonBGate;
      }

      if (showId === "1396" && seasonNumber === "1" && seasonARequests === 0) {
        seasonARequests += 1;
        markSeasonAStarted();
        await seasonAGate;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(data),
      });
      if (showId === "108978") markSeasonBFinished();
      if (showId === "1396" && seasonNumber === "1" && seasonARequests === 1) {
        markSeasonAFinished();
      }
    });

    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });
    await navigateClientSide(page, "/show/1396/season/1");
    await seasonAStarted;
    await navigateClientSide(page, "/show/108978/season/2");
    await seasonBStarted;

    await expect(page).toHaveURL(/\/show\/108978\/season\/2/);
    await expect(page.locator(".animate-pulse").first()).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Breaking Bad");
    await expect(page).not.toHaveTitle(/Breaking Bad/);
    await expect(page.locator('meta[property="og:title"]')).not.toHaveAttribute(
      "content",
      /Breaking Bad/,
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      /show\/108978\/season\/2/,
    );
    await expect(page).not.toHaveTitle(/Show 108978/);

    releaseSeasonB();
    await seasonBFinished;
    await expect(page.locator("body")).toContainText("Fargo Season Two");

    await expect(page).toHaveTitle(/Fargo/);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", /Fargo/);

    releaseSeasonA();
    await seasonAFinished;
    await waitForBrowserPaint(page);
    await expect(page.locator("body")).toContainText("Fargo Season Two");
    await expect(page.locator("body")).not.toContainText("Breaking Bad Season One");

    await navigateClientSide(page, "/show/1396/season/1");
    await expect(page.locator("body")).toContainText("Breaking Bad Season One");
    await expect(page).toHaveTitle(/Breaking Bad/);
  });

  test("hides loaded season A content and metadata while season B is pending", async ({ page }) => {
    const seasonA = structuredClone(MOCK_SEASON);
    seasonA.season.name = "Breaking Bad Season One";
    seasonA.season.overview = "Breaking Bad season synopsis must disappear.";
    seasonA.dubbingProjects[0].language = "sv-SE";

    const seasonB = structuredClone(MOCK_SEASON);
    seasonB.serie.id = 108978;
    seasonB.serie.name = "Fargo";
    seasonB.season.id = 108978;
    seasonB.season.season_number = 2;
    seasonB.season.name = "Fargo Season Two";
    seasonB.season.overview = "Fargo season synopsis.";
    seasonB.dubbingProjects = [];

    let releaseSeasonB = () => {};
    const seasonBGate = new Promise<void>((resolve) => {
      releaseSeasonB = resolve;
    });
    let markSeasonBStarted = () => {};
    const seasonBStarted = new Promise<void>((resolve) => {
      markSeasonBStarted = resolve;
    });
    let markSeasonBFinished = () => {};
    const seasonBFinished = new Promise<void>((resolve) => {
      markSeasonBFinished = resolve;
    });

    await page.route("**/api/season?**", async (route) => {
      const url = new URL(route.request().url());
      const showId = url.searchParams.get("id");
      if (showId === "108978") {
        markSeasonBStarted();
        await seasonBGate;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(mockSeasonPageResponse(seasonB)),
        });
        markSeasonBFinished();
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mockSeasonPageResponse(seasonA)),
      });
    });

    await page.goto("/show/1396", { waitUntil: "domcontentloaded" });
    await navigateClientSide(page, "/show/1396/season/1");
    await expect(page.locator("body")).toContainText("Breaking Bad Season One");
    await expect(page).toHaveTitle(/Breaking Bad.*Swedish/);
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
      "content",
      /Breaking Bad season synopsis must disappear\./,
    );

    await navigateClientSide(page, "/show/108978/season/2");
    await seasonBStarted;

    await expect(page.locator(".animate-pulse").first()).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Breaking Bad Season One");
    await expect(page.locator("body")).not.toContainText(
      "Breaking Bad season synopsis must disappear.",
    );
    await expect(page.locator("body")).not.toContainText("Swedish");
    await expect(page).not.toHaveTitle(/Breaking Bad|Swedish/);
    await expect(page.locator('meta[property="og:title"]')).not.toHaveAttribute(
      "content",
      /Breaking Bad|Swedish/,
    );
    await expect(page.locator('meta[property="og:description"]')).not.toHaveAttribute(
      "content",
      /Breaking Bad season synopsis/,
    );

    releaseSeasonB();
    await seasonBFinished;
    await expect(page.locator("body")).toContainText("Fargo Season Two");
    await expect(page).toHaveTitle(/Fargo/);
  });

  test("clears rendered episode metadata while the next route is loading", async ({ page }) => {
    const episodeB = structuredClone(MOCK_EPISODE);
    episodeB.episode.season_number = 2;
    episodeB.episode.episode_number = 2;
    episodeB.episode.name = "Fargo Selected Episode Two";
    episodeB.episode.overview = "A new Fargo story begins.";
    episodeB.episode.credits.cast[0].name = "Fargo Cast Actor";

    let releaseEpisodeB = () => {};
    const episodeBGate = new Promise<void>((resolve) => {
      releaseEpisodeB = resolve;
    });
    let markEpisodeBStarted = () => {};
    const episodeBStarted = new Promise<void>((resolve) => {
      markEpisodeBStarted = resolve;
    });
    await page.route("**/api/episode?**", async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("id") !== "108978") {
        await route.fallback();
        return;
      }

      markEpisodeBStarted();
      await episodeBGate;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mockEpisodePageResponse(episodeB)),
      });
    });

    await page.goto("/show/1396/season/1/episode/1", {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator("body")).toContainText(
      "Walter White starts cooking methamphetamine.",
    );
    await expect(page).toHaveTitle(/Pilot/);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", /Pilot/);

    await navigateClientSide(page, "/show/108978/season/2/episode/2");
    await episodeBStarted;

    await expect(page).not.toHaveTitle(/Pilot/);
    await expect(page.locator('meta[property="og:title"]')).not.toHaveAttribute("content", /Pilot/);
    await expect(page.locator("body")).not.toContainText(
      "Walter White starts cooking methamphetamine.",
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      /show\/108978\/season\/2\/episode\/2/,
    );
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      "content",
      /show\/108978\/season\/2\/episode\/2/,
    );

    releaseEpisodeB();
    await expect(page.locator("body")).toContainText("Fargo Selected Episode Two");
    await expect(page.locator("body")).toContainText("Fargo Cast Actor");
    await expect(page).toHaveTitle(/Fargo Selected Episode Two/);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
      "content",
      /Fargo Selected Episode Two/,
    );
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
      "content",
      /A new Fargo story begins\./,
    );
  });

  test("updates episode data across A to B to A with out-of-order responses", async ({ page }) => {
    const episodeA = structuredClone(MOCK_EPISODE);
    episodeA.episode.name = "Breaking Bad Delayed Episode One";
    const episodeB = structuredClone(MOCK_EPISODE);
    episodeB.episode.season_number = 2;
    episodeB.episode.episode_number = 2;
    episodeB.episode.name = "Fargo Selected Episode Two";
    episodeB.episode.overview = "A new Fargo story begins.";
    episodeB.episode.credits.cast[0].name = "Fargo Cast Actor";
    episodeB.episode.credits.cast[0].character = "Fargo Character";
    for (const project of episodeB.dubbingProjects) {
      for (const work of project.works || []) {
        if (work.actor_id === 17419) work.character_name = "Fargo Character";
      }
      for (const work of project.work || []) {
        if (work.actor_id === 17419) work.character_name = "Fargo Character";
      }
    }

    let releaseEpisodeA = () => {};
    const episodeAGate = new Promise<void>((resolve) => {
      releaseEpisodeA = resolve;
    });
    let markEpisodeAStarted = () => {};
    const episodeAStarted = new Promise<void>((resolve) => {
      markEpisodeAStarted = resolve;
    });
    let releaseEpisodeB = () => {};
    const episodeBGate = new Promise<void>((resolve) => {
      releaseEpisodeB = resolve;
    });
    let markEpisodeBStarted = () => {};
    const episodeBStarted = new Promise<void>((resolve) => {
      markEpisodeBStarted = resolve;
    });
    let markEpisodeAFinished = () => {};
    const episodeAFinished = new Promise<void>((resolve) => {
      markEpisodeAFinished = resolve;
    });
    let episodeARequests = 0;

    await page.route("**/api/episode?**", async (route) => {
      const url = new URL(route.request().url());
      const showId = url.searchParams.get("id");

      if (showId === "108978") {
        markEpisodeBStarted();
        await episodeBGate;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(mockEpisodePageResponse(episodeB)),
        });
        return;
      }

      if (episodeARequests === 0) {
        episodeARequests += 1;
        markEpisodeAStarted();
        await episodeAGate;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mockEpisodePageResponse(episodeA)),
      });
      if (episodeARequests === 1) markEpisodeAFinished();
    });

    await page.goto("/show/1396");
    await navigateClientSide(page, "/show/1396/season/1");
    await navigateClientSide(page, "/show/1396/season/1/episode/1");
    await episodeAStarted;
    await navigateClientSide(page, "/show/108978/season/2/episode/2");
    await episodeBStarted;

    await expect(page).toHaveURL(/\/show\/108978\/season\/2\/episode\/2/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      /show\/108978\/season\/2\/episode\/2/,
    );
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      "content",
      /show\/108978\/season\/2\/episode\/2/,
    );
    await expect(page).not.toHaveTitle(/Breaking Bad/);
    await expect(page.locator('meta[property="og:title"]')).not.toHaveAttribute(
      "content",
      /Breaking Bad/,
    );
    await expect(page.locator("body")).not.toContainText("Breaking Bad Delayed Episode One");
    await expect(page.locator("body")).not.toContainText("Walter White");

    releaseEpisodeB();
    await expect(page.locator("body")).toContainText("Fargo Selected Episode Two");
    await expect(page.locator("body")).toContainText("Fargo Cast Actor");
    await expect(page).toHaveTitle(/Fargo Selected Episode Two/);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
      "content",
      /Fargo Selected Episode Two/,
    );
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
      "content",
      /A new Fargo story begins\./,
    );
    await expect(page).not.toHaveTitle(/^Series$/);

    releaseEpisodeA();
    await episodeAFinished;
    await waitForBrowserPaint(page);
    await expect(page.locator("body")).toContainText("Fargo Selected Episode Two");
    await expect(page.locator("body")).not.toContainText("Breaking Bad Delayed Episode One");

    await navigateClientSide(page, "/show/1396/season/1/episode/1");
    await expect(page.locator("body")).toContainText("Breaking Bad Delayed Episode One");
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      "content",
      /show\/1396\/season\/1\/episode\/1/,
    );
  });

  test("mounts the season skeleton while the season request is delayed", async ({ page }) => {
    await setupMockApi(page);
    await page.goto("/show/1396");
    await page.route("**/api/season?**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MOCK_SEASON),
      });
    });

    await page.locator('a[href*="/show/1396/season/1"]').first().click();
    await expect(page).toHaveURL(/\/show\/1396\/season\/1/);
    await expect(page.locator(".animate-pulse").first()).toBeVisible();
    await expect(page.getByText("Walter White begins a new chapter.")).toBeVisible();
  });

  test("shows an error for a timed out French season request", async ({ page }) => {
    await setupMockApi(page);
    await page.context().addCookies([
      {
        name: "user_lang",
        value: "fr",
        url: "http://localhost:3050",
        sameSite: "Lax",
      },
    ]);
    await page.goto("/fr/show/108978/season/1?dub=524", {
      waitUntil: "domcontentloaded",
    });

    await expect(page).toHaveURL("/fr/show/108978/season/1?dub=524");
    await expect(page.locator(".animate-pulse").first()).toBeVisible();
    await expect(page.getByText("Impossible de charger ce contenu pour le moment.")).toBeVisible();
  });

  test("renders Video Game detail page with localized voice cast", async ({ page }) => {
    const api = await setupMockApi(page);
    await page.goto("/game/1942", { waitUntil: "domcontentloaded" });

    // Verify game title and voice actors
    await expect(page.getByRole("heading", { name: "The Witcher 3: Wild Hunt" })).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator("body")).toContainText("Geralt de Riv");
    await expect(page.locator("body")).toContainText("Daniel Lobé");

    api.expectNoErrors();
  });

  test("renders Audiobook detail page with narrator information", async ({ page }) => {
    const api = await setupMockApi(page);
    await page.goto("/audiobook/401", { waitUntil: "domcontentloaded" });

    // Verify audiobook title, author, and narrator
    await expect(page.getByRole("heading", { name: "Dune" })).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator("body")).toContainText("Frank Herbert");
    await expect(page.locator("body")).toContainText("Richard Darbois");

    api.expectNoErrors();
  });

  test("renders Podcast detail page with voice cast", async ({ page }) => {
    const api = await setupMockApi(page);
    await page.goto("/podcast/101", { waitUntil: "domcontentloaded" });

    // Verify podcast title and cast
    await expect(page.getByRole("heading", { name: /L.*Ombre du Doute/i })).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator("body")).toContainText("Richard Darbois");

    api.expectNoErrors();
  });
});
