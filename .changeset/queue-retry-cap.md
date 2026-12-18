---
"@app/website": patch
---

Stop Wikipedia queue workers from looping on failures. A queue whose required secret is missing (`NUXT_TMDB_API_KEY` for the scan, `NUXT_GOOGLE_AI_KEY` for the extraction) is now paused: the worker reads nothing, so no attempt is consumed, sends one admin notice an hour, and the admin queue page shows a "Processing is paused" banner naming the missing secret. A request that keeps failing for its own reasons is archived as failed after 10 attempts (with its last error) so it shows under "Needs attention", and a hidden message that was already read is shown as "Retrying" with its failure count instead of "Running, started N hours ago".
