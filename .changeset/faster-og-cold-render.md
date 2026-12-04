---
"@app/website": patch
---

Cut the cold render of a preview image from about 3 seconds to well under one. The card no longer uses blurred CSS `box-shadow`s (satori turns each into an SVG Gaussian blur filter that cost resvg about 700 ms) or an `overflow: hidden` root (27 full-canvas masks), the database and provider lookups now run concurrently, and photo cards go from resvg's raw pixels straight into the palette quantizer instead of through an encode and decode. Responses that rendered the card carry a `Server-Timing` header with the time spent in each stage.
