---
"@app/website": patch
---

Actually use the bundled Japanese preview font. The character list shipped next to the font as a `.txt` asset, and Nitro names an inlined asset after its file name without the extension, so it collided with the `.ttf` and came back as a string where bytes were expected; the loader then silently fell back to fetching a Noto subset from Google Fonts for every new Japanese title. The list now lives in code, a test fails if two font files share a name once the extension is removed, and a missing bundled font is logged.
