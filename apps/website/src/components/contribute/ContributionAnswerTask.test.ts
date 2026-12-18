import { describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import ContributionAnswerTask from "./ContributionAnswerTask.vue";
import type { AnswerTask } from "../../utils/contribution-tasks";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), searchStudios: vi.fn() }));
mockNuxtImport("$fetch", () => mocks.fetch);
mockNuxtImport("useI18n", () => () => ({ t: (key: string) => key, locale: { value: "fr-FR" } }));
mockNuxtImport("useLocalePath", () => () => (path: string) => path);
vi.mock("../../composables/useAdminLookups", () => ({
  useAdminLookups: () => ({ searchStudios: mocks.searchStudios }),
}));

const mount = async (task: AnswerTask) => {
  mocks.fetch.mockResolvedValue({ title: "The Matrix" });
  mocks.searchStudios.mockResolvedValue([{ id: 7, name: "Studio Seven" }]);
  const wrapper = await mountSuspended(ContributionAnswerTask, {
    props: { task, submitting: false, error: null },
    global: { mocks: { $t: (key: string) => key } },
  });
  await flushPromises();
  return wrapper;
};

describe("ContributionAnswerTask", () => {
  it("emits yes and no for a credit check and shows the title", async () => {
    const wrapper = await mount({
      category: "confirm_work_credit",
      id: 9,
      language: "fr-FR",
      media: { kind: "movie", contentId: 603 },
      actor: { id: 4, firstname: "Ada", lastname: "Lovelace" },
      role: "Neo",
    });
    expect(wrapper.text()).toContain("The Matrix");
    await wrapper.get("[data-test=answer-positive]").trigger("click");
    await wrapper.get("[data-test=answer-negative]").trigger("click");
    expect(wrapper.emitted("answer")).toEqual([[{ answer: "yes" }], [{ answer: "no" }]]);
  });

  it("emits same or different for a duplicate pair", async () => {
    const actor = (id: number) => ({
      id,
      firstname: "Jo",
      lastname: "Doe",
      tmdbId: null,
      wikidataId: null,
      nationality: null,
      dateOfBirth: null,
      workCount: 2,
    });
    const wrapper = await mount({
      category: "report_duplicate_actor",
      id: "1:2",
      actors: [actor(1), actor(2)],
    });
    await wrapper.get("[data-test=answer-positive]").trigger("click");
    expect(wrapper.emitted("answer")).toEqual([[{ answer: "same" }]]);
  });

  it("offers to create a studio that does not exist yet and answers with its name", async () => {
    const wrapper = await mount({
      category: "assign_project_studio",
      id: 5,
      language: "fr-FR",
      media: { kind: "movie", contentId: 603 },
      workCount: 4,
    });
    expect(wrapper.get("[data-test=submit-answer]").attributes("disabled")).toBeDefined();
    await wrapper.get("input[type=search]").setValue("Brand New");
    await new Promise((resolve) => setTimeout(resolve, 350));
    await flushPromises();
    await wrapper.get("[data-test=create-studio]").trigger("click");
    await wrapper.get("[data-test=submit-answer]").trigger("click");
    expect(wrapper.emitted("answer")).toEqual([[{ studio_name: "Brand New" }]]);
  });

  it("sends the localized name with the interface language", async () => {
    const wrapper = await mount({
      category: "localize_character",
      id: "c1",
      name: "Neo",
      appearances: [],
    });
    await wrapper.get("input[type=text]").setValue("  Néo ");
    await wrapper.get("[data-test=submit-answer]").trigger("click");
    expect(wrapper.emitted("answer")).toEqual([[{ language: "fr", name: "Néo" }]]);
  });

  it("emits the picked role of a Wikipedia review, or none", async () => {
    const wrapper = await mount({
      category: "review_wikipedia_credit",
      id: 3,
      media: { kind: "movie", contentId: 603 },
      language: "fr-FR",
      sourceCharacterName: "Big Boss",
      originalActor: "",
      actor: "Jo Doe",
      roles: [{ id: "role-1", name: "Boss" }],
    });
    await wrapper.get("input[value=none]").setValue(true);
    await wrapper.get("[data-test=submit-answer]").trigger("click");
    expect(wrapper.emitted("answer")).toEqual([[{ answer: "none" }]]);
  });
});
