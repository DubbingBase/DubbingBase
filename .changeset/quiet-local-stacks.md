---
"@app/supabase": patch
"@app/website": patch
---

Use Supabase CLI v3’s native Docker stack to isolate local development by Git worktree. Preserve explicit test ports, named stacks, and custom CLI state directories, and stop the Nuxt process group when the launcher receives a termination signal.
