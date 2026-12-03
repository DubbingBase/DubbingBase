---
"@app/website": patch
---

Queue a movie or TV show for the Wikipedia dubbing discovery again when a visitor opens its page and it has no dubbing data yet, but only when its TMDB popularity reaches a threshold (default 20, set with `ENQUEUE_ON_NAVIGATE_MIN_POPULARITY`, or `off`). Adult titles and titles without a Wikidata id are skipped, and so is any deployment that has the scheduled tasks disabled.
