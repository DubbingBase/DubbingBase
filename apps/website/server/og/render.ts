import { renderAsync } from "@resvg/resvg-js";
import satori from "satori";
import sharp from "sharp";
import type { OgElement } from "./element";
import type { Font } from "satori";
import { loadAdditionalFont, loadBaseFonts } from "./fonts";
import { OG_HEIGHT, OG_WIDTH } from "./templates";

/** Rendering is CPU work on the server that also answers pages, so only a few run at once. */
const MAX_CONCURRENT_RENDERS = 2;
const MAX_QUEUED_RENDERS = 24;

export class OgBusyError extends Error {
  constructor() {
    super("The OG image renderer is busy");
    this.name = "OgBusyError";
  }
}

let running = 0;
const waiting: Array<() => void> = [];

async function acquire(): Promise<void> {
  if (running < MAX_CONCURRENT_RENDERS) {
    running += 1;
    return;
  }
  if (waiting.length >= MAX_QUEUED_RENDERS) throw new OgBusyError();
  // The slot is handed over without being released, so `running` stays the same.
  await new Promise<void>((resolve) => waiting.push(resolve));
}

function release(): void {
  const next = waiting.shift();
  if (next) next();
  else running -= 1;
}

/**
 * Rasterised photos make lossless PNGs of 0.5 to 1 MB, and some crawlers (WhatsApp) drop previews
 * that heavy. An adaptive 256-colour palette with dithering keeps them visually identical at a
 * fifth of the size. The original is kept if quantizing fails or does not help.
 */
const SHRINK_ABOVE_BYTES = 200_000;

async function shrinkPng(png: Uint8Array): Promise<Uint8Array> {
  // Cards without photos are already small, and the palette would band their smooth gradients.
  if (png.byteLength <= SHRINK_ABOVE_BYTES) return png;
  try {
    const smaller = await sharp(png).png({ palette: true, quality: 85, effort: 6 }).toBuffer();
    return smaller.byteLength < png.byteLength ? smaller : png;
  } catch (error) {
    console.warn(
      "[OG] Could not quantize the PNG:",
      error instanceof Error ? error.message : error,
    );
    return png;
  }
}

export async function renderOgPng(
  template: OgElement,
  options: { locale?: string; fonts?: Font[] } = {},
): Promise<Uint8Array> {
  await acquire();
  try {
    const svg = await satori(template, {
      width: OG_WIDTH,
      height: OG_HEIGHT,
      fonts: options.fonts ?? (await loadBaseFonts()),
      loadAdditionalAsset: (languageCode, segment) =>
        loadAdditionalFont(languageCode, segment, options.locale),
      onStyleError: (error) => console.warn("[OG] Ignored style:", error),
    });
    // Satori turns text into paths, so the rasteriser needs no fonts of its own.
    const image = await renderAsync(svg, {
      fitTo: { mode: "width", value: OG_WIDTH },
      font: { loadSystemFonts: false },
    });
    const png = image.asPng();
    if (png.byteLength === 0) throw new Error("The OG renderer returned an empty PNG");
    return await shrinkPng(png);
  } finally {
    release();
  }
}
