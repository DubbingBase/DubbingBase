---
"@app/website": patch
---

Pause a rate-limited provider for the whole server instead of retrying per call. The first 429 (or 503 with Retry-After) from TMDB, TVDB, Wikidata, Wikipedia or IGDB holds every call to that provider for its Retry-After (2 s, doubling to 30 s without one, at most 120 s); one probe call goes through when the pause ends. Cached answers are still served during a pause, callers fall back to their stale copy or fail at once, and the media queue worker leaves scans alone while the provider they depend on is paused. TMDB calls no longer retry a 429 on their own.
