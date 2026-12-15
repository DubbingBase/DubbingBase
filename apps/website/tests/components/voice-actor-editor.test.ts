import { mockNuxtImport, mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { readBody } from "h3";
import { enableAutoUnmount, flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import VoiceActorEditor from "../../src/pages/voice-actor/[voiceActorId]/edit.vue";

const mocks = vi.hoisted(() => ({
  getProfile: vi.fn(),
  getWorks: vi.fn(),
  isLinkedTo: vi.fn(),
}));
const subject = "1bfad6a4-ed1f-47f0-b76e-3c174cf67810";
const profile = {
  id: 17,
  firstname: "Test",
  lastname: "Voice actor",
  bio: "Existing biography",
  social_media_links: null,
  profile_picture: "https://example.test/qa.webp",
  updated_at: "2026-12-01T10:00:00Z",
};

mockNuxtImport("useSupabaseUser", () => () => ({
  value: { sub: "1bfad6a4-ed1f-47f0-b76e-3c174cf67810", app_metadata: { role: "standard" } },
}));
mockNuxtImport("useSupabaseClient", () => () => ({
  from: () => ({ select: () => ({ eq: mocks.getWorks }) }),
}));
vi.mock("~/composables/useVoiceActorProfileRecord", () => ({
  useVoiceActorProfileRecord: () => ({ getProfile: mocks.getProfile }),
}));
mockNuxtImport("useVoiceActorOwnership", () => () => ({ isLinkedTo: mocks.isLinkedTo }));

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.resetAllMocks();
  mocks.getProfile.mockResolvedValue(profile);
  mocks.getWorks.mockResolvedValue({ data: [], error: null });
  mocks.isLinkedTo.mockResolvedValue(true);
});

describe("voice actor editor", () => {
  it("hydrates the profile and checks ownership even if credits cannot load", async () => {
    mocks.getWorks.mockResolvedValue({ data: null, error: new Error("Credits failed") });
    const editor = await mountSuspended(VoiceActorEditor, { route: "/voice-actor/17/edit" });
    await flushPromises();

    expect(mocks.isLinkedTo).toHaveBeenCalledWith(subject, 17);
    expect(editor.get('input[placeholder="e.g. Richard"]').element).toHaveProperty("value", "Test");
    expect(editor.text()).toContain("The linked credits could not be loaded.");
    expect(editor.get('button[type="submit"]').attributes("disabled")).toBeUndefined();
    const photo = editor.findAll("button").find((button) => /Upload image/i.test(button.text()));
    expect(photo).toBeDefined();
    expect(photo?.attributes("disabled")).toBeUndefined();
  });

  it("submits a biography edit with the loaded profile version despite a failed ownership lookup", async () => {
    mocks.isLinkedTo.mockRejectedValue(new Error("Ownership unavailable"));
    const editor = await mountSuspended(VoiceActorEditor, { route: "/voice-actor/17/edit" });
    await flushPromises();

    const sent = vi.fn();
    registerEndpoint("/api/update-voice-actor", {
      method: "POST",
      handler: async (event) => {
        const payload: unknown = await readBody(event);
        sent(payload);
        return { profile: { ...profile, bio: "Updated biography" } };
      },
    });
    await editor.get("textarea").setValue("Updated biography");
    await editor.get("form").trigger("submit");
    await flushPromises();

    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({
        voice_actor_id: 17,
        expected_updated_at: profile.updated_at,
        updates: { bio: "Updated biography" },
      }),
    );
  });

  it("does not render a blank editor if the profile itself cannot load", async () => {
    mocks.getProfile.mockRejectedValue(new Error("Profile failed"));
    const editor = await mountSuspended(VoiceActorEditor, { route: "/voice-actor/17/edit" });
    expect(editor.get('[role="alert"]').text()).toContain("The profile could not be loaded.");
    expect(editor.find('button[type="submit"]').exists()).toBe(false);
  });

  it("does not offer standard accounts the admin-only catalog creation action", async () => {
    const editor = await mountSuspended(VoiceActorEditor, { route: "/voice-actor/17/edit" });
    const link = editor.findAll("button").find((button) => /Link new work/i.test(button.text()));
    expect(link).toBeDefined();
    await link?.trigger("click");
    const commercial = editor
      .findAll("button")
      .find((button) => /^📺\s*Commercial/.test(button.text()));
    expect(commercial).toBeDefined();
    await commercial?.trigger("click");
    expect(editor.text()).toMatch(/SEARCH OR CREATE|Search or create/i);
    expect(editor.findAll("button").some((button) => /Create new/i.test(button.text()))).toBe(
      false,
    );
  });
});
