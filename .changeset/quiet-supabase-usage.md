---
"@app/website": patch
---

Reduce Supabase usage: the idle media queue worker now backs off to one readiness check per minute, and the known-content-id snapshot is kept for 15 minutes (writes through the website or API still refresh it, at most every 2 minutes).
