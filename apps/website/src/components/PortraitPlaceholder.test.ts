import { describe, expect, it } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import PortraitPlaceholder from "./PortraitPlaceholder.vue";

describe("PortraitPlaceholder", () => {
  it("shows the initials of a named person", async () => {
    const wrapper = await mountSuspended(PortraitPlaceholder, { props: { name: "tom hanks jr" } });
    expect(wrapper.text()).toBe("TH");
    expect(wrapper.find("svg").exists()).toBe(false);
  });

  it.each([undefined, null, "", "   "])(
    "shows the person icon, never a '?', for %j",
    async (name) => {
      const wrapper = await mountSuspended(PortraitPlaceholder, { props: { name } });
      expect(wrapper.find("svg").exists()).toBe(true);
      expect(wrapper.text()).toBe("");
    },
  );
});
