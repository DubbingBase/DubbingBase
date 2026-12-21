import { describe, expect, it } from "vitest";
import { validatePrepareMediaPayload } from "./prepare-payload";

describe("prepare_media request contract", () => {
  it("requires a Wikipedia source language", () => {
    expect(
      validatePrepareMediaPayload({ tmdbId: 42, type: "movie", dubbing_language: "fr-FR" }),
    ).toEqual({
      ok: false,
      reason: "A valid Wikipedia source language is required",
    });
  });

  it("rejects invalid Wikipedia identifiers and Simple Wikipedia, including the legacy alias", () => {
    for (const source of [
      { wikipedia_language: "FR-fr" },
      { wikipedia_language: "simple" },
      { language: "simple" },
    ]) {
      expect(
        validatePrepareMediaPayload({
          tmdbId: 42,
          type: "movie",
          dubbing_language: "en-US",
          ...source,
        }).ok,
      ).toBe(false);
    }
  });

  it("requires a supported regional dubbing target", () => {
    expect(
      validatePrepareMediaPayload({ tmdbId: 42, type: "movie", wikipedia_language: "en" }),
    ).toEqual({
      ok: false,
      reason: "A regional dubbing language is required (for example fr-FR)",
    });
    expect(
      validatePrepareMediaPayload({
        tmdbId: 42,
        type: "movie",
        wikipedia_language: "en",
        dubbing_language: "fr",
      }).ok,
    ).toBe(false);
  });

  it("keeps the Wikipedia source and dubbing target distinct", () => {
    expect(
      validatePrepareMediaPayload({
        tmdbId: 42,
        type: "movie",
        wikipedia_language: "en",
        dubbing_language: "en-US",
      }),
    ).toMatchObject({
      ok: true,
      value: { wikipediaLanguage: "en", dubbingLanguage: "en-US" },
    });
  });

  it("treats the deprecated language property only as the Wikipedia source", () => {
    expect(
      validatePrepareMediaPayload({
        tmdbId: 42,
        type: "tv",
        language: "en",
        dubbing_language: "en-US",
      }),
    ).toMatchObject({
      ok: true,
      value: { wikipediaLanguage: "en", dubbingLanguage: "en-US" },
    });
  });

  it("only accepts movies and shows", () => {
    expect(
      validatePrepareMediaPayload({
        tmdbId: 42,
        type: "video_game",
        wikipedia_language: "en",
        dubbing_language: "en-US",
      }),
    ).toEqual({ ok: false, reason: "Invalid media type" });
  });
});
