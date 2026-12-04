---
"@app/website": patch
"@app/supabase": patch
---

Queue a movie or TV show for the Wikipedia dubbing discovery again when a visitor opens its page and it has no dubbing data yet, but only for well-known titles that are out: at least 2,000 TMDB votes for a movie or 500 for a show (`ENQUEUE_ON_NAVIGATE_MIN_VOTES_MOVIE` / `_TV`, or `off`), released at least 30 days ago (`ENQUEUE_ON_NAVIGATE_MIN_AGE_DAYS`). There is no upper age, so classics qualify. A title is queued at most once every 30 days: the new `enqueue_media_fetch_on_navigate` RPC refuses a title whose scan was archived within the cooldown, and a server remembers each title it handled for an hour. Adult titles and titles without a Wikidata id are skipped, and so is any deployment that has the scheduled tasks disabled.
