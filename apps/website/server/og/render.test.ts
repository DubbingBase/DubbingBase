// @vitest-environment node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import type { Font } from "satori";
import { describe, expect, it } from "vitest";
import { OG_SUBJECTS, entityCard, type OgCard, type OgEntityCard, type OgSubject } from "./card";
import type { OgChild } from "./element";
import { getOgStrings } from "./strings";
import { OG_SUBJECT_STYLES, subjectStrings } from "./subjects";
import { OgBusyError, renderOgPng } from "./render";
import { MAX_LANGUAGE_CHIPS, buildOgTemplate, titleFontSize } from "./templates";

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

const LANGUAGES = ["French", "Japanese", "Spanish", "German", "Italian", "Korean"];

/** The same facts for every kind of card, so any difference in output comes from the kind. */
function fullCard(subject: OgSubject, locale = "en"): OgEntityCard {
  const person = OG_SUBJECT_STYLES[subject].shape === "portrait";
  return entityCard({
    locale,
    subject,
    title: person ? "Donald Reignoux" : "The Fellowship of the Ring",
    subtitle: person ? "French" : "2001",
    image: person ? portrait : poster,
    backdrop,
    roleCount: 312,
    languages: LANGUAGES,
    strip: thumbs,
  });
}

const CARDS: Record<string, OgCard> = {
  home: { kind: "home", locale: "en" },
  "home-fr": { kind: "home", locale: "fr" },
  ...Object.fromEntries(OG_SUBJECTS.map((subject) => [subject, fullCard(subject)])),
  "movie-fr-no-images": entityCard({
    locale: "fr",
    subject: "movie",
    title: "Avatar : le dernier maître de l'air",
    subtitle: "2005",
  }),
  "voice-actor-fr-no-picture": entityCard({
    locale: "fr",
    subject: "voice-actor",
    title: "Jean-Baptiste Alexandre de la Rochefoucauld-Montmorency",
    roleCount: 1,
  }),
  "game-es": entityCard({
    locale: "es",
    subject: "game",
    title: "Baldur's Gate 3",
    subtitle: "2023",
    image: poster,
    backdrop,
    languages: ["Inglés", "Francés"],
  }),
  // Characters Inter does not have; the font loader fetches Noto subsets when it can.
  "voice-actor-ja": entityCard({
    locale: "ja",
    subject: "voice-actor",
    title: "山寺 宏一",
    subtitle: "日本",
    image: portrait,
    roleCount: 1200,
    languages: ["日本語"],
    strip: thumbs.slice(0, 2),
  }),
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

  it("quantizes photo cards from raw pixels into a smaller, still valid 1200x630 PNG", async () => {
    const card = CARDS.movie;
    if (!card) throw new Error("The movie fixture is missing");
    const template = buildOgTemplate(card);
    const lossless = await renderOgPng(template, { fonts: FONTS, locale: card.locale });
    const quantized = await renderOgPng(template, {
      fonts: FONTS,
      locale: card.locale,
      photos: true,
    });
    expect([...quantized.subarray(0, 4)]).toEqual(PNG_SIGNATURE);
    const view = new DataView(quantized.buffer, quantized.byteOffset, quantized.byteLength);
    expect(view.getUint32(16)).toBe(1200);
    expect(view.getUint32(20)).toBe(630);
    expect(quantized.byteLength).toBeLessThan(lossless.byteLength);
  });

  describe("coherence between kinds of card", () => {
    function texts(node: OgChild): string[] {
      if (node === null || node === undefined || node === false) return [];
      if (typeof node === "string" || typeof node === "number") return [String(node)];
      if (Array.isArray(node)) return node.flatMap(texts);
      return texts(node.props.children);
    }
    function shape(node: OgChild): string {
      if (node === null || node === undefined || node === false) return "";
      if (typeof node === "string" || typeof node === "number") return "text";
      if (Array.isArray(node)) return node.map(shape).join(",");
      return `${node.type}(${shape(node.props.children)})`;
    }
    const images = (node: OgChild): number =>
      node === null || node === undefined || typeof node !== "object"
        ? 0
        : Array.isArray(node)
          ? node.reduce((sum: number, child) => sum + images(child), 0)
          : (node.type === "img" ? 1 : 0) + images(node.props.children);

    it("draws the same elements in the same order for every kind", () => {
      const shapes = new Set(
        OG_SUBJECTS.map((subject) => shape(buildOgTemplate(fullCard(subject)))),
      );
      expect([...shapes]).toHaveLength(1);
    });

    it.each(OG_SUBJECTS)("%s shows its kind, title, facts, languages and brand", (subject) => {
      const card = fullCard(subject);
      const strings = getOgStrings(card.locale);
      const shown = texts(buildOgTemplate(card));
      const labels = subjectStrings(strings, subject);
      for (const expected of [
        labels.label,
        labels.languages,
        card.title,
        card.subtitle,
        // One chip slot goes to the "+N more" chip, so the row stays on a single line.
        ...LANGUAGES.slice(0, MAX_LANGUAGE_CHIPS - 1),
        strings.more(LANGUAGES.length - (MAX_LANGUAGE_CHIPS - 1)),
        "DubbingBase",
        "dubbingbase.com",
        ...(card.roleCount === null ? [] : [strings.role(card.roleCount)]),
      ]) {
        expect(shown).toContain(expected);
      }
      // The image, the backdrop when there is one, the brand mark and the poster strip.
      expect(images(buildOgTemplate(card))).toBe(
        1 + (card.backdrop ? 1 : 0) + 1 + card.strip.length,
      );
    });

    it("translates every label of every kind in every locale", () => {
      for (const locale of ["en", "fr", "es", "ja"]) {
        const strings = getOgStrings(locale);
        for (const subject of OG_SUBJECTS) {
          const { label, languages } = subjectStrings(strings, subject);
          expect(label).not.toBe("");
          expect(languages).not.toBe("");
        }
      }
    });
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
