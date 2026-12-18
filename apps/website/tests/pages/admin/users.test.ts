import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { getQuery } from "h3";
import { expect, it, vi } from "vitest";
import UsersPage from "../../../src/pages/admin/users.vue";

it("renders the search while loading and fetches page two only on demand", async () => {
  const firstPage = Promise.withResolvers<{ users: UserFixture[]; hasMore: boolean }>();
  const row = (n: number) => ({
    id: String(n),
    email: `user${n}@example.test`,
    app_metadata: { role: "user", trusted: false, blocked: false },
    created_at: "2026-02-01T00:00:00Z",
  });
  type UserFixture = ReturnType<typeof row>;
  const load = vi.fn((page: string) =>
    page === "1" ? firstPage.promise : { users: [row(25)], hasMore: false },
  );
  registerEndpoint("/api/list_users", (event) => load(String(getQuery(event).page)));

  const wrapper = await mountSuspended(UsersPage);
  try {
    expect(wrapper.find("input").exists()).toBe(true);
    firstPage.resolve({ users: [row(1)], hasMore: true });
    await vi.waitFor(() => expect(wrapper.text()).toContain("user1@example.test"));
    expect(load).toHaveBeenCalledExactlyOnceWith("1");
    await wrapper.get('[data-testid="user-page-next"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.text()).toContain("user25@example.test"));
    expect(load.mock.calls.map(([page]) => page)).toEqual(["1", "2"]);
    expect(wrapper.text()).not.toContain("user1@example.test");
  } finally {
    firstPage.resolve({ users: [], hasMore: false });
    wrapper.unmount();
  }
});
