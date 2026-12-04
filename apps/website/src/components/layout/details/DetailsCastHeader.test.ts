import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import { createI18n } from "vue-i18n";
import en from "../../../../i18n/locales/en.json";
import DetailsCastHeader from "./DetailsCastHeader.vue";

describe("DetailsCastHeader completion", () => {
  it("shows what counts for the selected cast view", async () => {
    const wrapper = mount(DetailsCastHeader, {
      global: {
        plugins: [createI18n({ legacy: false, locale: "en", messages: { en } })],
      },
      props: { title: "Cast & Crew" },
    });

    try {
      expect(wrapper.find("p").exists()).toBe(false);

      await wrapper.setProps({
        completion: { complete: 1, total: 4, percent: 25, requiresVoiceActor: true },
      });
      expect(wrapper.get("p").text()).toBe(
        "25% complete · 1/4 cast entries with a voice actor and TVDB link",
      );

      await wrapper.setProps({
        completion: { complete: 2, total: 4, percent: 50, requiresVoiceActor: false },
      });
      expect(wrapper.get("p").text()).toBe("50% linked to TVDB · 2/4 cast entries");
    } finally {
      wrapper.unmount();
    }
  });
});
