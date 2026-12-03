---
"@app/website": patch
---

Prepare the Node build for running next to the Worker: the static asset cache headers from `public/_headers` are repeated as Nitro `routeRules` (Cloudflare Assets ignores them on Node), the image provider is pinned to `none` so Node does not add the `/_ipx` route, and `/api/health` reports status and version for uptime checks.
