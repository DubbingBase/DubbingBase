---
"@app/supabase": patch
---

Fix the admin queue list timing out (HTTP 500) on large archives: `get_media_queue_items` now selects each archive's newest page of rows, served by new `enqueued_at` indexes, before extracting any JSON, instead of building and sorting every archived row. Results and ordering are unchanged.
