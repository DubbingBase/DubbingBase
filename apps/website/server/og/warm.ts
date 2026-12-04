import { renderOgPng } from "./render";
import { buildOgTemplate } from "./templates";

/**
 * The first render in a process parses Inter and, for Japanese, the 2 MB Noto Sans JP subset, and
 * loads the native rasteriser and quantizer: 0.3 s locally and about twice that on the VPS, which
 * the first visitor of each deploy would otherwise wait for. Rendering the home card once on
 * start-up pays it before any request arrives. It runs in the background and never fails the boot.
 */
export default defineNitroPlugin(() => {
  if (import.meta.dev) return;
  void (async () => {
    try {
      for (const locale of ["en", "ja"]) {
        await renderOgPng(buildOgTemplate({ kind: "home", locale }), { locale, photos: true });
      }
    } catch (error) {
      console.warn("[OG] Warm-up render failed:", error instanceof Error ? error.message : error);
    }
  })();
});
