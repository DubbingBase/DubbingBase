import type { Font } from "satori";
import { BUNDLED_JAPANESE_CHARACTERS } from "./japanese-charset";

type FontData = Font["data"];

let inter: Font[] | undefined;

function toBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return null;
}

/**
 * Inter covers Latin, Cyrillic and Greek. The files are Nitro server assets (registered in
 * nuxt.config.ts under `og-fonts`), so they ship inside the build whatever directory it runs from.
 */
export async function loadBaseFonts(): Promise<Font[]> {
  if (inter) return inter;
  const storage = useStorage("assets:og-fonts");
  const regular: unknown = await storage.getItemRaw("Inter-Regular.ttf");
  const bold: unknown = await storage.getItemRaw("Inter-Bold.ttf");
  const regularBytes = toBytes(regular);
  const boldBytes = toBytes(bold);
  if (!regularBytes || !boldBytes)
    throw new Error("The Inter font files are missing from the build");
  const fonts: Font[] = [
    { name: "Inter", data: Buffer.from(regularBytes), weight: 400, style: "normal" },
    { name: "Inter", data: Buffer.from(boldBytes), weight: 700, style: "normal" },
  ];
  inter = fonts;
  return fonts;
}

/**
 * Japanese text is the one non-Latin script the site is translated into, so a subset of Noto Sans
 * JP Bold ships with the server: kana plus every JIS X 0208 character (about 6,900, kanji of the
 * common and rare levels), 2 MB. Fetching a subset from Google Fonts instead costs two round
 * trips on the first render of each new title, which put cold Japanese cards over a second.
 * Characters outside the set still fall back to the network.
 */
export interface BundledFont {
  font: Font;
  /** Every non-ASCII character the file has a glyph for. */
  characters: ReadonlySet<string>;
}

let bundledJapanese: Promise<BundledFont | null> | undefined;

async function readBundledJapanese(): Promise<BundledFont | null> {
  const data: unknown = await useStorage("assets:og-fonts").getItemRaw("NotoSansJP-Bold-jis.ttf");
  const bytes = toBytes(data);
  if (!bytes) {
    // Not an error that stops a card, but it puts a network round trip back on every new title.
    console.warn("[OG] The bundled Japanese font is missing from the build; using Google Fonts");
    return null;
  }
  return {
    font: { name: "Noto Sans JP", data: Buffer.from(bytes), weight: 700, style: "normal" },
    characters: new Set(Array.from(BUNDLED_JAPANESE_CHARACTERS)),
  };
}

function loadBundledJapanese(): Promise<BundledFont | null> {
  bundledJapanese ??= readBundledJapanese().catch((error: unknown) => {
    console.warn(
      "[OG] Could not read the bundled Japanese font:",
      error instanceof Error ? error.message : error,
    );
    return null;
  });
  return bundledJapanese;
}

/** True when every character that is not plain ASCII is in the bundled set. */
export function isCoveredBy(bundled: BundledFont, segment: string): boolean {
  return Array.from(segment).every(
    (character) => (character.codePointAt(0) ?? 0) < 0x80 || bundled.characters.has(character),
  );
}

/** Noto family per script satori reports for text Inter has no glyphs for. */
const SCRIPT_FAMILIES: Record<string, string> = {
  "ja-JP": "Noto Sans JP",
  "ko-KR": "Noto Sans KR",
  "zh-CN": "Noto Sans SC",
  "zh-TW": "Noto Sans TC",
  "zh-HK": "Noto Sans HK",
  "ar-AR": "Noto Sans Arabic",
  "th-TH": "Noto Sans Thai",
  "he-IL": "Noto Sans Hebrew",
  "bn-IN": "Noto Sans Bengali",
  "ta-IN": "Noto Sans Tamil",
  "te-IN": "Noto Sans Telugu",
  "ml-IN": "Noto Sans Malayalam",
  "kn-IN": "Noto Sans Kannada",
  "gu-IN": "Noto Sans Gujarati",
  "pa-IN": "Noto Sans Gurmukhi",
  "si-LK": "Noto Sans Sinhala",
  "km-KH": "Noto Sans Khmer",
  "my-MM": "Noto Sans Myanmar",
  "ka-GE": "Noto Sans Georgian",
  "hy-AM": "Noto Sans Armenian",
  "am-ET": "Noto Sans Ethiopic",
  devanagari: "Noto Sans Devanagari",
  symbol: "Noto Sans Symbols",
  math: "Noto Sans Math",
  unknown: "Noto Sans",
};

// An old Safari user agent makes Google Fonts answer with TrueType, which satori can read
// (it cannot read WOFF2).
const LEGACY_USER_AGENT =
  "Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8; de-at) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1";
/**
 * Satori reports Han characters shared by several languages as one code such as
 * "ja-JP|zh-CN|zh-TW|zh-HK". Japanese pages get the Japanese glyph forms, others the simplified set.
 */
function pickFamily(languageCode: string, locale: string): string | undefined {
  const codes = languageCode.split("|");
  const preferred = codes.find((code) => code.toLowerCase().startsWith(locale)) ?? codes.at(-1);
  const match = codes.length > 1 && locale !== "ja" ? "zh-CN" : preferred;
  return SCRIPT_FAMILIES[match ?? "unknown"] ?? SCRIPT_FAMILIES.unknown;
}

const FONT_FETCH_TIMEOUT_MS = 4000;
const FONT_CACHE_LIMIT = 64;
const fontCache = new Map<string, Promise<FontData | null>>();

async function fetchGoogleFont(family: string, text: string): Promise<FontData | null> {
  const cssUrl = new URL("https://fonts.googleapis.com/css2");
  cssUrl.searchParams.set("family", `${family}:wght@700`);
  cssUrl.searchParams.set("text", text);
  const css = await fetch(cssUrl, {
    headers: { "User-Agent": LEGACY_USER_AGENT },
    signal: AbortSignal.timeout(FONT_FETCH_TIMEOUT_MS),
  });
  if (!css.ok) return null;
  const fontUrl =
    /src: url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\) format\('(?:opentype|truetype)'\)/.exec(
      await css.text(),
    )?.[1];
  if (!fontUrl) return null;
  const font = await fetch(fontUrl, { signal: AbortSignal.timeout(FONT_FETCH_TIMEOUT_MS) });
  return font.ok ? await font.arrayBuffer() : null;
}

/**
 * Satori calls this for each run of text no loaded font covers (Japanese, Korean, Arabic, ...).
 * It fetches a Noto font subset holding only those characters, so a transient Google Fonts
 * outage costs the glyphs, not the image. Results are kept per script and text.
 */
export async function loadAdditionalFont(
  languageCode: string,
  segment: string,
  locale = "en",
  readBundled: () => Promise<BundledFont | null> = loadBundledJapanese,
): Promise<string | Font[]> {
  // No emoji set is bundled: leave them out instead of drawing blank boxes.
  if (languageCode === "emoji") return "";
  const family = pickFamily(languageCode, locale);
  if (!family) return [];
  if (family === "Noto Sans JP") {
    const bundled = await readBundled();
    if (bundled && isCoveredBy(bundled, segment)) return [bundled.font];
  }
  const key = `${family}:${segment}`;
  let pending = fontCache.get(key);
  if (!pending) {
    pending = fetchGoogleFont(family, segment).catch((error: unknown) => {
      console.warn(
        `[OG] Could not load ${family}:`,
        error instanceof Error ? error.message : error,
      );
      return null;
    });
    fontCache.set(key, pending);
    if (fontCache.size > FONT_CACHE_LIMIT) {
      const oldest = fontCache.keys().next().value;
      if (oldest !== undefined) fontCache.delete(oldest);
    }
  }
  const data = await pending;
  if (!data) {
    // Retry on the next render instead of pinning a failure.
    fontCache.delete(key);
    return [];
  }
  // Satori keeps one font per name and weight, so a second subset of the same family (kana first,
  // then kanji) would be ignored and its glyphs drawn as boxes. Each subset gets its own name.
  return [{ name: key, data, weight: 700, style: "normal" }];
}
