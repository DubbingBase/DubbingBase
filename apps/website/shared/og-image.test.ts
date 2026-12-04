import { describe, expect, it } from "vitest";
import {
  buildOgImagePath,
  getOgImageMetadata,
  isOgImagesEnabled,
  OG_TEMPLATE_VERSION,
} from "./og-image";

const fallback = {
  url: "https://dubbingbase.com/android-chrome-512x512.png",
  width: 512,
  height: 512,
  twitterCard: "summary" as const,
};

describe("og image metadata", () => {
  it("builds versioned, localised paths", () => {
    expect(buildOgImagePath({ type: "home" }, "en")).toBe(
      `/og/home.png?lang=en&v=${OG_TEMPLATE_VERSION}`,
    );
    expect(buildOgImagePath({ type: "voice-actor", id: 7 }, "fr")).toBe(
      `/og/voice-actor/7.png?lang=fr&v=${OG_TEMPLATE_VERSION}`,
    );
    expect(buildOgImagePath({ type: "episode", id: 1, season: 2, episode: 3 }, "ja")).toBe(
      `/og/episode/1/2/3.png?lang=ja&v=${OG_TEMPLATE_VERSION}`,
    );
  });

  it("advertises the generated card as a large image", () => {
    expect(
      getOgImageMetadata({
        enabled: true,
        ref: { type: "movie", id: 603 },
        locale: "en",
        siteUrl: "https://dubbingbase.com",
        fallback,
      }),
    ).toEqual({
      url: `https://dubbingbase.com/og/movie/603.png?lang=en&v=${OG_TEMPLATE_VERSION}`,
      generated: true,
      width: 1200,
      height: 630,
      twitterCard: "summary_large_image",
    });
  });

  it("keeps the page's own picture when cards are off or the id is unusable", () => {
    const off = getOgImageMetadata({
      enabled: false,
      ref: { type: "movie", id: 603 },
      locale: "en",
      siteUrl: "https://dubbingbase.com",
      fallback,
    });
    expect(off).toEqual({ ...fallback, generated: false });

    for (const id of [0, -3, 1.5, Number.NaN]) {
      expect(
        getOgImageMetadata({
          enabled: true,
          ref: { type: "voice-actor", id },
          locale: "en",
          siteUrl: "https://dubbingbase.com",
          fallback,
        }).generated,
      ).toBe(false);
    }
  });

  it("reads the flag from runtime config values", () => {
    expect(isOgImagesEnabled(true)).toBe(true);
    expect(isOgImagesEnabled("true")).toBe(true);
    expect(isOgImagesEnabled("TRUE")).toBe(true);
    expect(isOgImagesEnabled(false)).toBe(false);
    expect(isOgImagesEnabled("false")).toBe(false);
    expect(isOgImagesEnabled(undefined)).toBe(false);
  });
});
