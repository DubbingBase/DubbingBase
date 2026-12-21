import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { ref } from "vue";
import Profile from "../../../src/pages/profile/index.vue";

const mocks = vi.hoisted(() => ({
  eq: vi.fn(),
  from: vi.fn(),
}));
const user = ref<{ sub: string; user_metadata: { username: string } } | null>(null);

mockNuxtImport("useSupabaseUser", () => () => user);
mockNuxtImport("useLocalePath", () => () => (path: string) => path);
mockNuxtImport("useSupabaseClient", () => () => ({
  from: mocks.from,
  auth: { updateUser: vi.fn() },
}));

const mounted: Array<{ unmount: () => void }> = [];

beforeEach(() => {
  user.value = { sub: "user-1", user_metadata: { username: "Ada" } };
  const result = Promise.resolve({ data: [], error: null });
  const query = { select: vi.fn(), eq: mocks.eq, order: vi.fn(), limit: vi.fn(() => result) };
  query.select.mockReturnValue(query);
  mocks.eq.mockReset().mockReturnValue(query);
  query.order.mockReturnValue(query);
  mocks.from.mockReset().mockReturnValue(query);
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe("profile page", () => {
  it("loads the audit log of the signed-in user by their JWT subject, not an undefined id", async () => {
    const wrapper = await mountSuspended(Profile, { route: "/profile" });
    mounted.push(wrapper);
    await flushPromises();

    expect(mocks.from).toHaveBeenCalledWith("audit_logs");
    expect(mocks.eq).toHaveBeenCalledWith("user_id", "user-1");
  });
});
