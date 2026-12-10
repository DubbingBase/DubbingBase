---
"@app/website": patch
---

Remove the Cloudflare Worker deployment now that the VPS serves production. The pipeline builds only the Node server and deploys it to the VPS; `wrangler.toml`, `public/_headers`, the `wrangler` dependency and the Worker-only code paths are gone (the Cloudflare KV and `caches.default` lookups, the `cf` fetch options, the upload rate-limit binding, `waitUntil`, and the `event.context.cloudflare` readers). Provider responses and key-value results are cached only in the SQLite store, and the `edgeCache()` option and its cache-hit header are renamed accordingly. The legal page names OVH as the web server host alongside Cloudflare as CDN.
