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
