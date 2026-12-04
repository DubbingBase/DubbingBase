// @vitest-environment node
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadAdditionalFont, isCoveredBy, type BundledFont } from "./fonts";
import { BUNDLED_JAPANESE_CHARACTERS } from "./japanese-charset";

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

const BUNDLED: BundledFont = {
  font: { name: "Noto Sans JP", data: Buffer.from([9]), weight: 700, style: "normal" },
  characters: new Set(Array.from("吹き替え言語日本語")),
};
const readBundled = () => Promise.resolve(BUNDLED);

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

  it("serves Japanese text the bundled font covers without touching the network", async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error("the network must not be used")));
    vi.stubGlobal("fetch", fetchSpy);
    for (const code of ["ja-JP", "ja-JP|zh-CN|zh-TW|zh-HK"]) {
      expect(await loadAdditionalFont(code, "吹き替え言語", "ja", readBundled)).toEqual([
        BUNDLED.font,
      ]);
    }
    // Plain ASCII inside a run (digits, spaces) does not need a glyph from the bundled set.
    expect(await loadAdditionalFont("ja-JP", "日本語 2", "ja", readBundled)).toEqual([
      BUNDLED.font,
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("falls back to Google Fonts for a character the bundled font lacks", async () => {
    stubGoogleFonts();
    const result = await loadAdditionalFont("ja-JP", "日本鬱", "ja", readBundled);
    expect(Array.isArray(result) ? result.map((font) => font.name) : []).toEqual([
      "Noto Sans JP:日本鬱",
    ]);
  });

  it("does not use the Japanese font for other scripts", async () => {
    stubGoogleFonts();
    const result = await loadAdditionalFont("ko-KR", "안녕", "ko", readBundled);
    expect(Array.isArray(result) ? result.map((font) => font.name) : []).toEqual([
      "Noto Sans KR:안녕",
    ]);
  });
});

describe("bundled font files", () => {
  it("never share a name once the extension is removed", () => {
    // Nitro inlines each server asset as a chunk named after the file without its extension, so
    // `x.ttf` and `x.txt` collide, and the text one comes back as a string where bytes are
    // expected. That silently disabled the bundled Japanese font on the first attempt.
    const stems = readdirSync(resolve(import.meta.dirname, "../og-fonts")).map((file) =>
      file.replace(/\.[^.]+$/, ""),
    );
    expect(new Set(stems).size).toBe(stems.length);
  });
});

describe("bundled Japanese character set", () => {
  const bundled: BundledFont = {
    font: { name: "Noto Sans JP", data: Buffer.from([0]), weight: 700, style: "normal" },
    characters: new Set(Array.from(BUNDLED_JAPANESE_CHARACTERS)),
  };

  it.each([
    ["a real title with a fullwidth hyphen-minus", "THE BATMAN－ザ・バットマン－"],
    ["fullwidth colon and slash", "スパイダーマン：ノー・ウェイ・ホーム／ライオン・キング"],
    ["tilde, wave dash and minus sign", "～〜−–—"],
    ["quotes, ellipsis and stars", "“君の名は。”…★♥"],
    ["kanji of both JIS levels", "千と千尋の神隠し 鬱 躊躇"],
  ])("covers %s, so no network font is needed", (_label, text) => {
    expect(isCoveredBy(bundled, text)).toBe(true);
  });
});
