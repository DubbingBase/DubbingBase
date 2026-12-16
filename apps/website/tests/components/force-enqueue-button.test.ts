import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { ref } from "vue";
import ForceEnqueueButton from "../../src/components/ForceEnqueueButton.vue";

const user = ref<{
  app_metadata: { role: string };
  user_metadata?: { role: string };
} | null>(null);
mockNuxtImport("useSupabaseUser", () => () => user);

enableAutoUnmount(afterEach);

describe("forced media analysis button", () => {
  it.each([
    { account: "guest", currentUser: null, visible: false },
    {
      account: "standard",
      currentUser: { app_metadata: { role: "standard" } },
      visible: false,
    },
    {
      account: "standard with a user metadata role",
      currentUser: { app_metadata: { role: "standard" }, user_metadata: { role: "admin" } },
      visible: false,
    },
    { account: "admin", currentUser: { app_metadata: { role: "admin" } }, visible: true },
  ])("has the expected visibility for $account", async ({ currentUser, visible }) => {
    user.value = currentUser;
    const wrapper = await mountSuspended(ForceEnqueueButton, {
      props: { mediaType: "movie", mediaId: 1 },
    });

    expect(wrapper.find('[aria-label="Force enqueue media"]').exists()).toBe(visible);
  });
});
