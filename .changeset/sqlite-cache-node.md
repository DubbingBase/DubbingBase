---
"@app/website": patch
---

Add a SQLite cache (`node:sqlite`) for the Node deployment, which has neither Cloudflare KV nor the Workers Cache API. Production Node builds store the provider cache, the IGDB POST cache and the stale-while-error fallback in `CACHE_SQLITE_PATH` (default `.data/cache.sqlite`) and sweep expired rows hourly. The Worker keeps using KV and the Cache API unchanged. GET responses cached through Cloudflare's `cf` fetch option are not cached on Node yet.
