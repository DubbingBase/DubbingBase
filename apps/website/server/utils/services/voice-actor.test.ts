import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, invalidateKnownContentIds } = vi.hoisted(() => ({
  rpc: vi.fn(),
  invalidateKnownContentIds: vi.fn(),
}));

vi.mock("../db/client", () => ({
  useSupabaseAdmin: () => ({ rpc }),
}));

vi.mock("../db/known-content-ids", () => ({ invalidateKnownContentIds }));

import { applyWikipediaCredits } from "./voice-actor";

const source = { language: "fr", pageId: 12, revisionId: 34 };
const credit = {
  firstname: "First",
  lastname: "Actor",
  actorId: 7,
  originalActor: "Original Actor",
  sourceCharacterName: "Hannah",
  role: { reference: "17", name: "Hannah" },
};

describe("applyWikipediaCredits", () => {
  beforeEach(() => {
    rpc.mockReset();
    invalidateKnownContentIds.mockReset();
  });

  it("invalidates the known content ids after persisting credits", async () => {
    rpc.mockResolvedValue({
      data: { new_voice_actors: 0, credits_added: 1, credits_overlapped: 0, credits_pending: 0 },
      error: null,
    });

    await applyWikipediaCredits(42, "movie", "fr-FR", source, [credit]);

    expect(invalidateKnownContentIds).toHaveBeenCalledTimes(1);
  });

  it("does not invalidate when nothing was written", async () => {
    await applyWikipediaCredits(42, "movie", "fr-FR", source, []);
    expect(invalidateKnownContentIds).not.toHaveBeenCalled();

    rpc.mockResolvedValue({ data: null, error: new Error("rpc failed") });
    await expect(applyWikipediaCredits(42, "movie", "fr-FR", source, [credit])).rejects.toThrow(
      "rpc failed",
    );
    expect(invalidateKnownContentIds).not.toHaveBeenCalled();
  });

  it("persists a batch with one transactional RPC", async () => {
    rpc.mockResolvedValue({
      data: {
        new_voice_actors: 1,
        credits_added: 2,
        credits_overlapped: 3,
        credits_pending: 1,
      },
      error: null,
    });

    await expect(
      applyWikipediaCredits(42, "movie", "fr-FR", source, [
        credit,
        { ...credit, firstname: "Second", actorId: null, role: null },
      ]),
    ).resolves.toEqual({
      newVoiceActors: 1,
      creditsAdded: 2,
      creditsOverlapped: 3,
      creditsPending: 1,
    });

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("apply_wikipedia_credits", {
      p_content_id: 42,
      p_content_type: "movie",
      p_language: "fr-FR",
      p_wikipedia_language: "fr",
      p_page_id: 12,
      p_revision_id: 34,
      p_credits: [
        {
          firstname: "First",
          lastname: "Actor",
          actor_id: 7,
          original_actor: "Original Actor",
          source_character_name: "Hannah",
          role_reference: "17",
          role_name: "Hannah",
        },
        {
          firstname: "Second",
          lastname: "Actor",
          actor_id: null,
          original_actor: "Original Actor",
          source_character_name: "Hannah",
          role_reference: null,
          role_name: null,
        },
      ],
    });
  });

  it("does not call the database for an empty extraction", async () => {
    await expect(applyWikipediaCredits(42, "movie", "fr-FR", source, [])).resolves.toEqual({
      newVoiceActors: 0,
      creditsAdded: 0,
      creditsOverlapped: 0,
      creditsPending: 0,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("propagates persistence errors so the queue can retry", async () => {
    const error = new Error("database unavailable");
    rpc.mockResolvedValue({ data: null, error });

    await expect(applyWikipediaCredits(42, "movie", "fr-FR", source, [credit])).rejects.toBe(error);
  });
});
