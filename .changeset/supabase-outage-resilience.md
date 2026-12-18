---
"@app/website": patch
---

Keep the website serving when Supabase is throttled or unreachable. Server Supabase calls now time out and trip a circuit breaker instead of piling up pending renders; public data projections fall back to the last stored value for up to three days; Cloudflare may serve stale pages on origin errors (`stale-if-error`); the queue dispatcher skips its tick while the circuit is open; and each Node worker sheds public requests past `MAX_INFLIGHT_REQUESTS` (default 96) with a fast 503 instead of letting renders pile up until the process runs out of memory.
