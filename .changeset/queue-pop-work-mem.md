---
"@app/supabase": patch
---

Raise `work_mem` to 16 MB on the media queue pop functions so a large backlog is sorted in memory instead of spilling temp files to disk.
