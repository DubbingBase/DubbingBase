---
"@app/website": patch
"@app/supabase": patch
---

Skip the database call when a visited title was scanned within its cooldown: the new `get_recent_wiki_scans` RPC gives the server one snapshot of the recent scans, kept for an hour, instead of reading the whole scan archive for each visit.
