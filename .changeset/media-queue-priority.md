---
"@app/supabase": minor
"@app/website": minor
---

Make priority real in the media queues: workers now claim manual (priority) requests before ordinary ones instead of reading strictly first-in first-out, and an admin can move a waiting request to the front from the queue page (it also starts a dispatcher run, like a manual request). The queue page can sort oldest or newest first, and the redundant "Start processing" button is removed since the dispatcher drains the queues every minute.
