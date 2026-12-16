import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { ref } from "vue";
import ContributionHub from "../../../src/pages/contribute/index.vue";

const mocks = vi.hoisted(() => ({ fetchScore: vi.fn(), fetchRecentActivity: vi.fn() }));
const user = ref<{ sub: string; user_metadata: { username: string } } | null>(null);
mockNuxtImport("useContributionHub", () => () => mocks);
mockNuxtImport("useSupabaseUser", () => () => user);
mockNuxtImport("useLocalePath", () => () => (path: string) => path);

const mounted: Array<{ unmount: () => void }> = [];

async function mountPage() {
  const wrapper = await mountSuspended(ContributionHub, { route: "/contribute" });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  user.value = null;
  mocks.fetchScore.mockReset();
  mocks.fetchRecentActivity.mockReset().mockResolvedValue([]);
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe("contribution hub", () => {
  it("shows community activity to visitors and asks them to sign in for a score", async () => {
    mocks.fetchRecentActivity.mockResolvedValue([
      {
        id: "activity-1",
        user_name: "Ada",
        entity_name: "Example Studio",
        created_at: "2026-11-28T12:00:00Z",
        points_awarded: 10,
      },
    ]);

    const wrapper = await mountPage();

    expect(mocks.fetchScore).not.toHaveBeenCalled();
    expect(wrapper.get('a[href^="/login"]').text()).toContain("Sign in");
    expect(wrapper.text()).toContain("Ada contributed to Example Studio");
    expect(wrapper.text()).toContain("+10 pts");
    expect(wrapper.get('a[href="/contribute/task/play"]').exists()).toBe(true);
  });

  it("shows the signed-in contributor's score and progress toward Silver", async () => {
    user.value = { sub: "user-1", user_metadata: { username: "Ada" } };
    mocks.fetchScore.mockResolvedValue(35);

    const wrapper = await mountPage();

    expect(mocks.fetchScore).toHaveBeenCalledWith("user-1");
    expect(wrapper.get('a[href="/profile"]').text()).toBe("Ada");
    expect(wrapper.text()).toContain("Bronze contributor");
    expect(wrapper.text()).toContain("35 pts");
    expect(wrapper.get("progress").attributes("value")).toBe("35");
    expect(wrapper.get("progress").attributes("max")).toBe("2000");
    expect(wrapper.text()).toContain("No recent activities");
  });

  it("reports a score failure and shows Silver at the threshold after retry", async () => {
    user.value = { sub: "user-2", user_metadata: { username: "Grace" } };
    mocks.fetchScore.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValue(2000);
    mocks.fetchRecentActivity.mockRejectedValue(new Error("Unavailable"));

    const wrapper = await mountPage();

    expect(wrapper.text()).toContain("Could not load your score.");
    expect(wrapper.text()).toContain("Could not load recent contributions.");
    expect(wrapper.find("progress").exists()).toBe(false);
    await wrapper.get("section button").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("Silver contributor");
    expect(wrapper.text()).toContain("2,000 pts");
    expect(wrapper.find("progress").exists()).toBe(false);
  });
});
