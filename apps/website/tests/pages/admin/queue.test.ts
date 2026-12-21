import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { getQuery } from "h3";
import { expect, it, vi } from "vitest";
import QueuePage from "../../../src/pages/admin/queue.vue";

it("shows import jobs while the statistics and requester directory are still loading", async () => {
  const statistics = Promise.withResolvers<{ stats: { totals: { total_active: number } } }>();
  const requesters = Promise.withResolvers<{ users: { id: string; email: string }[] }>();
  const requestReview = vi.fn(() => ({ items: [] }));

  registerEndpoint("/api/admin/queue", (event) => {
    const { projection } = getQuery(event);
    if (projection !== "items") return statistics.promise;
    return {
      items: [
        {
          id: 1,
          queue_name: "wiki_scan",
          tmdb_id: 916017,
          media_type: "movie",
          status: "pending",
          created_at: "2026-12-08T08:00:00Z",
          read_ct: 0,
          is_manual: true,
          requested_by: "requester-id",
        },
      ],
    };
  });
  registerEndpoint("/api/list_users", () => requesters.promise);
  registerEndpoint("/api/admin/wikipedia-credit-review", requestReview);

  const page = await mountSuspended(QueuePage);
  try {
    await vi.waitFor(() => expect(page.text()).toContain("916017"));
    expect(page.text()).toContain("User (requeste)");
    expect(requestReview).not.toHaveBeenCalled();

    statistics.resolve({ stats: { totals: { total_active: 1 } } });
    requesters.resolve({ users: [{ id: "requester-id", email: "requester@example.test" }] });
    await vi.waitFor(() => expect(page.text()).toContain("requester@example.test"));
  } finally {
    statistics.resolve({ stats: { totals: { total_active: 1 } } });
    requesters.resolve({ users: [] });
    page.unmount();
  }
});

it("groups recent failures by cause and offers a retry for the whole group", async () => {
  const failure = (id: number, tmdbId: number, message: string) => ({
    id,
    queue_name: "wiki_scan",
    tmdb_id: tmdbId,
    media_type: "movie",
    status: "failed",
    error_message: message,
    created_at: "2026-12-08T08:00:00Z",
    read_ct: 1,
    is_manual: false,
    requested_by: null,
    season_number: null,
    episode_number: null,
  });

  registerEndpoint("/api/admin/queue", (event) => {
    const { projection, status } = getQuery(event);
    if (projection === "stats") {
      return { stats: { totals: { total_active: 0 }, wiki_scan: { completed: 8, error: 2 } } };
    }
    if (status !== "failed") return { items: [] };
    return {
      items: [
        failure(
          1,
          11,
          'No "fr" Wikipedia sitelink found on Wikidata (https://www.wikidata.org/wiki/Q1)',
        ),
        failure(
          2,
          12,
          'No "fr" Wikipedia sitelink found on Wikidata (https://www.wikidata.org/wiki/Q2)',
        ),
        failure(3, 13, "TMDB API error: 404 Not Found"),
      ],
    };
  });
  registerEndpoint("/api/list_users", () => ({ users: [] }));

  const page = await mountSuspended(QueuePage);
  try {
    await vi.waitFor(() => expect(page.text()).toContain("3 recent failures in 2 causes"));
    expect(page.text()).toContain("20% failed");

    const attention = page
      .findAll('[role="tab"]')
      .find((tab) => tab.text().includes("Needs attention"));
    await attention?.trigger("click");

    await vi.waitFor(() => expect(page.text()).toContain("Retry 2"));
    expect(page.text()).toContain("Retry 1");
    expect(page.text()).toContain("TMDB API error: 404 Not Found");
  } finally {
    page.unmount();
  }
});

it("shows a hidden message that was read several times as retrying, not as running", async () => {
  registerEndpoint("/api/admin/queue", (event) => {
    const { projection } = getQuery(event);
    if (projection !== "items") return { stats: { totals: { total_active: 1 } } };
    return {
      items: [
        {
          id: 12,
          queue_name: "wiki_scan",
          tmdb_id: 12,
          media_type: "movie",
          status: "processing",
          created_at: "2026-12-08T08:00:00Z",
          read_ct: 65,
          is_manual: true,
          requested_by: null,
        },
      ],
    };
  });
  registerEndpoint("/api/list_users", () => ({ users: [] }));

  const page = await mountSuspended(QueuePage);
  try {
    await vi.waitFor(() => expect(page.text()).toContain("Retrying"));
    expect(page.text()).toContain("Failed 64 time(s)");
    expect(page.text()).not.toContain("Running, started");
  } finally {
    page.unmount();
  }
});

it("warns that a stage is paused when a server secret is missing", async () => {
  registerEndpoint("/api/admin/queue", (event) => {
    const { projection } = getQuery(event);
    if (projection !== "items") {
      return {
        stats: { totals: { total_active: 0 } },
        missingConfig: { wiki_scan: ["NUXT_TMDB_API_KEY"], wiki_extract: [] },
      };
    }
    return { items: [] };
  });
  registerEndpoint("/api/list_users", () => ({ users: [] }));

  const page = await mountSuspended(QueuePage);
  try {
    await vi.waitFor(() => expect(page.text()).toContain("Processing is paused"));
    expect(page.text()).toContain("NUXT_TMDB_API_KEY is not configured");
  } finally {
    page.unmount();
  }
});
