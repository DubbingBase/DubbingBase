---
"@app/website": patch
"@app/shared-logic": patch
---

Use one shared policy to set adaptive Cloudflare freshness for public detail pages based on confirmed dubbing data and enable asynchronous revalidation. Missing provider metadata does not change the detail TTL.
