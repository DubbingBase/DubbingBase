import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { readBody, getHeader } from "h3";
import { flushPromises } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import VoiceActorMergeReview from "./VoiceActorMergeReview.vue";

describe("shared admin voice actor merge review", () => {
  it("requires a source and reason, then submits the preview and shows the receipt", async () => {
    const previewToken = "a".repeat(64);
    const effects = { creditsToMove: 3, creditsToConsolidate: 1, creditConflicts: 0 };
    const apply = vi.fn<(body: unknown, key: string | undefined) => void>();
    registerEndpoint("/api/admin/voice-actors/42/merge-preview", {
      method: "POST",
      handler: () => ({
        keepId: 42,
        previewToken,
        actors: [
          { id: 42, firstname: "Sam", lastname: "Example" },
          { id: 87, firstname: "Sam", lastname: "Example" },
        ],
        fields: [
          {
            field: "bio",
            conflict: true,
            options: [
              { actorId: 42, value: "First bio" },
              { actorId: 87, value: "Second bio" },
            ],
          },
        ],
        effects,
        blockers: [],
      }),
    });
    registerEndpoint("/api/admin/voice-actors/42/merge", {
      method: "POST",
      handler: async (event) => {
        apply(await readBody<unknown>(event), getHeader(event, "idempotency-key"));
        return {
          keepId: 42,
          mergedIds: [87],
          mergedCount: 1,
          auditId: "test-audit",
          effects,
          replayed: false,
        };
      },
    });

    const wrapper = await mountSuspended(VoiceActorMergeReview, {
      props: { keepId: 42, duplicateIds: [87] },
    });
    await wrapper.get("button").trigger("click");
    await flushPromises();

    expect(wrapper.text()).toContain("Second bio");
    expect(wrapper.get("button").attributes("disabled")).toBeDefined();
    await wrapper.get("input[value='87']").setValue(true);
    await wrapper.get("textarea").setValue("Verified duplicate");
    await wrapper.get("button").trigger("click");
    await flushPromises();

    expect(apply).toHaveBeenCalledWith(
      { duplicateIds: [87], previewToken, fieldSources: { bio: 87 }, reason: "Verified duplicate" },
      expect.stringMatching(/^[0-9a-f-]{36}$/),
    );
    await vi.waitFor(() => expect(wrapper.get("[role=status]").text()).toContain("test-audit"));
    expect(wrapper.get("[role=status] a").attributes("href")).toContain("/voice-actor/42");
  });
});
