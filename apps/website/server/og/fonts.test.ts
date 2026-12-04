// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadAdditionalFont } from "./fonts";

async function fontNames(code: string, segment: string, locale: string): Promise<string[]> {
  const result = await loadAdditionalFont(code, segment, locale);
  return Array.isArray(result) ? result.map((font) => String(font.name)) : [];
}

function stubGoogleFonts(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL) => {
      const url = String(input);
      if (url.startsWith("https://fonts.googleapis.com/")) {
        return Promise.resolve(
          new Response("src: url(https://fonts.gstatic.com/s/subset.ttf) format('truetype');"),
        );
      }
      return Promise.resolve(new Response(new Uint8Array([1, 2, 3])));
    }),
  );
}

describe("loadAdditionalFont", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("gives each subset of a script its own font name", async () => {
    stubGoogleFonts();
    // Satori asks for kana and for kanji separately. It keeps one font per name and weight, so
    // two subsets under the same name would leave the second run drawn as boxes.
    const names = [
      ...(await fontNames("ja-JP", "きえ", "ja")),
      ...(await fontNames("ja-JP|zh-CN|zh-TW|zh-HK", "吹替", "ja")),
    ];
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    expect(names.every((name) => name.startsWith("Noto Sans JP"))).toBe(true);
  });

  it("returns nothing instead of throwing when Google Fonts is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await loadAdditionalFont("ko-KR", "안녕", "ko")).toEqual([]);
  });
});
