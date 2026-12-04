---
"@app/website": patch
---

Widen the bundled Japanese preview font so common title punctuation no longer falls back to Google Fonts. The subset covered kana and JIS X 0208, but the JIS table maps some positions (the hyphen-minus, for one) to code points that real titles never use, so a title such as "THE BATMAN－ザ・バットマン－" (fullwidth hyphen-minus, U+FF0D) still cost a network round trip on its first render, 319 ms on the VPS. The subset now also carries the Unicode punctuation, symbol and fullwidth ranges, 7,095 glyphs in all, and a test covers the characters that missed.
