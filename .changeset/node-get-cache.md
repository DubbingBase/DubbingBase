---
"@app/website": patch
---

Cache provider GET responses (TMDB, TVDB, OpenLibrary, Wikidata, iTunes) in the SQLite store on a production Node server, honouring the same `edgeCache()` lifetimes the Worker gets from Cloudflare's edge cache. Cached answers carry `cf-cache-status: HIT` so the existing TMDB log line and stale fallback keep working. The Worker is unchanged.
