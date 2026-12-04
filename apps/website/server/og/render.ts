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
 * fifth of the size. It starts from resvg's raw pixels, which skips encoding a lossless PNG only
 * to decode it again. Cards without photos are small already, and a palette would band their
 * smooth gradients, so they keep the lossless PNG.
 */
async function quantize(pixels: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  return await sharp(pixels, { raw: { width, height, channels: 4 } })
    .png({ palette: true, quality: 70, effort: 3 })
    .toBuffer();
}

/** Milliseconds spent in each stage of one render, for the `Server-Timing` header. */
export type OgTimings = Record<string, number>;

export async function renderOgPng(
  template: OgElement,
  options: { locale?: string; fonts?: Font[]; timings?: OgTimings; photos?: boolean } = {},
): Promise<Uint8Array> {
  const { timings } = options;
  let mark = performance.now();
  const lap = (stage: string): void => {
    const now = performance.now();
    if (timings) timings[stage] = Math.round(now - mark);
    mark = now;
  };
  await acquire();
  lap("queue");
  try {
    const svg = await satori(template, {
      width: OG_WIDTH,
      height: OG_HEIGHT,
      fonts: options.fonts ?? (await loadBaseFonts()),
      loadAdditionalAsset: (languageCode, segment) =>
        loadAdditionalFont(languageCode, segment, options.locale),
      onStyleError: (error) => console.warn("[OG] Ignored style:", error),
    });
    lap("layout");
    // Satori turns text into paths, so the rasteriser needs no fonts of its own.
    const image = await renderAsync(svg, {
      fitTo: { mode: "width", value: OG_WIDTH },
      font: { loadSystemFonts: false },
    });
    // Photos are quantized from the raw pixels; everything else is encoded as it is.
    const png = options.photos
      ? await quantize(image.pixels, image.width, image.height)
      : image.asPng();
    lap("raster");
    if (png.byteLength === 0) throw new Error("The OG renderer returned an empty PNG");
    return png;
  } finally {
    release();
  }
}
