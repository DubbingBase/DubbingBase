---
"@app/website": patch
---

Add a `DISABLE_SCHEDULED_TASKS` runtime switch that makes the queue dispatcher and the daily trending enqueue return without work, so a second deployment sharing the same Supabase project (the VPS next to the Cloudflare Worker) does not run the crons. The Worker keeps running them when the variable is unset.
