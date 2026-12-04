---
"@app/website": patch
---

Clear the Worker's cron schedules on deploy. Removing the `[triggers]` section did not remove them, because Wrangler only replaces a Worker's schedules when `crons` is present; an empty `crons = []` does. The VPS now owns the scheduled tasks alone.
