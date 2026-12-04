// @vitest-environment node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import type { Font } from "satori";
import { describe, expect, it } from "vitest";
import type { OgCard } from "./card";
import { OgBusyError, renderOgPng } from "./render";
import { buildOgTemplate, titleFontSize } from "./templates";

const FONT_DIR = resolve(import.meta.dirname, "../og-fonts");
const FONTS: Font[] = [
  { name: "Inter", data: readFileSync(join(FONT_DIR, "Inter-Regular.ttf")), weight: 400 },
  { name: "Inter", data: readFileSync(join(FONT_DIR, "Inter-Bold.ttf")), weight: 700 },
];

/** A gradient PNG standing in for a poster or portrait. */
function fakeImage(width: number, height: number, from: string, to: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${width / 2}" cy="${height / 3}" r="${width / 5}" fill="rgba(255,255,255,0.35)"/></svg>`;
  const png = new Resvg(svg).render().asPng();
  return `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
}

const poster = fakeImage(330, 495, "#7c3aed", "#0ea5e9");
const backdrop = fakeImage(780, 440, "#1e3a8a", "#be185d");
const portrait = fakeImage(320, 320, "#f59e0b", "#10b981");
const thumbs = [
  fakeImage(84, 126, "#ef4444", "#f59e0b"),
  fakeImage(84, 126, "#22c55e", "#0ea5e9"),
  fakeImage(84, 126, "#a855f7", "#ec4899"),
  fakeImage(84, 126, "#64748b", "#0f172a"),
];

const CARDS: Record<string, OgCard> = {
  home: { kind: "home", locale: "en" },
  "home-fr": { kind: "home", locale: "fr" },
  movie: {
    kind: "media",
    locale: "en",
    mediaKind: "movie",
    title: "The Lord of the Rings: The Fellowship of the Ring",
    subtitle: "2001",
    poster,
    backdrop,
    languages: ["French", "Japanese", "Spanish", "German", "Italian", "Korean"],
  },
  "show-no-images": {
    kind: "media",
    locale: "fr",
    mediaKind: "series",
    title: "Avatar : le dernier maître de l'air",
    subtitle: "2005",
    poster: null,
    backdrop: null,
    languages: [],
  },
  game: {
    kind: "media",
    locale: "es",
    mediaKind: "game",
    title: "Baldur's Gate 3",
    subtitle: "2023",
    poster,
    backdrop,
    languages: ["Inglés", "Francés"],
  },
  episode: {
    kind: "media",
    locale: "en",
    mediaKind: "episode",
    title: "The Last Agni Kai",
    subtitle: "Avatar: The Last Airbender · S3 E20",
    poster,
    backdrop,
    languages: ["French"],
  },
  "voice-actor": {
    kind: "person",
    locale: "en",
    personKind: "voice-actor",
    name: "Donald Reignoux",
    nationality: "French",
    portrait,
    roleCount: 312,
    languages: ["French", "English"],
    posters: thumbs,
  },
  "voice-actor-initial": {
    kind: "person",
    locale: "fr",
    personKind: "voice-actor",
    name: "Jean-Baptiste Alexandre de la Rochefoucauld-Montmorency",
    nationality: null,
    portrait: null,
    roleCount: 1,
    languages: [],
    posters: [],
  },
  actor: {
    kind: "person",
    locale: "en",
    personKind: "actor",
    name: "Keanu Reeves",
    nationality: "Canada",
    portrait,
    roleCount: null,
    languages: ["French", "Spanish", "Japanese"],
    posters: [],
  },
  // Characters Inter does not have; the font loader fetches Noto subsets when it can.
  "voice-actor-ja": {
    kind: "person",
    locale: "ja",
    personKind: "voice-actor",
    name: "山寺 宏一",
    nationality: "日本",
    portrait,
    roleCount: 1200,
    languages: ["日本語"],
    posters: thumbs.slice(0, 2),
  },
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

describe("OG image rendering", () => {
  it.each(Object.entries(CARDS))("renders the %s card as a 1200x630 PNG", async (name, card) => {
    const png = await renderOgPng(buildOgTemplate(card), { fonts: FONTS, locale: card.locale });
    expect([...png.subarray(0, 4)]).toEqual(PNG_SIGNATURE);
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    expect(view.getUint32(16)).toBe(1200);
    expect(view.getUint32(20)).toBe(630);
    // Social crawlers drop previews that are too heavy (WhatsApp stops around 600 KB).
    expect(png.byteLength).toBeLessThan(600 * 1024);

    const previewDir = process.env.OG_PREVIEW_DIR;
    if (previewDir) {
      mkdirSync(previewDir, { recursive: true });
      writeFileSync(join(previewDir, `${name}.png`), png);
    }
  });

  it("shrinks long titles in steps", () => {
    expect(titleFontSize("Up", 80)).toBe(80);
    expect(titleFontSize("A".repeat(25), 80)).toBeLessThan(80);
    expect(titleFontSize("A".repeat(60), 80)).toBeLessThan(titleFontSize("A".repeat(25), 80));
  });

  it("exposes a busy error for the handler to turn into a 503", () => {
    expect(new OgBusyError().name).toBe("OgBusyError");
  });
});
