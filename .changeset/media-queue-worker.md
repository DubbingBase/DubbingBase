---
"@app/website": patch
---

Run the media queues with a single sequential worker instead of a once-a-minute cron that fanned out parallel lanes. The worker handles one message at a time, pauses between messages, backs off when Supabase is slow or failing, and only one server process runs it at a time.
