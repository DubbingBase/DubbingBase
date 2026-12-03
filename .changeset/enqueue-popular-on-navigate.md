---
"@app/website": patch
"@app/supabase": patch
---

Queue a movie or TV show for the Wikipedia dubbing discovery again when a visitor opens its page and it has no dubbing data yet, but only above a TMDB popularity threshold per type (movies 10, TV shows 50, set with `ENQUEUE_ON_NAVIGATE_MIN_POPULARITY_MOVIE` and `_TV`, or `off`). A title is queued at most once every 30 days: the new `enqueue_media_fetch_on_navigate` RPC refuses a title whose scan was archived within the cooldown, and a server remembers each title it handled for an hour. Adult titles and titles without a Wikidata id are skipped, and so is any deployment that has the scheduled tasks disabled.
