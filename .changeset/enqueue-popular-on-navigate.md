---
"@app/website": patch
"@app/supabase": patch
---

Queue a movie or TV show for the Wikipedia dubbing discovery again when a visitor opens its page and it has no dubbing data yet, but only for well-known titles that are out: at least 500 TMDB votes for a movie or 100 for a show, released at least 7 days ago. There is no upper age, so classics qualify. A title is not queued again while a scan of it is recent (3 days for a title released in the last 60 days, otherwise 30): the new `enqueue_media_fetch_on_navigate` RPC refuses a title whose scan was archived within the cooldown, and a server remembers each title it handled for an hour. Adult titles and titles without a Wikidata id are skipped, and so is any deployment that has the scheduled tasks disabled.
