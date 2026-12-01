---
"@app/website": minor
"@app/supabase": minor
---

Link film credits to movie characters. A credit can carry `movie_character_id` (set by `PATCH /api/v1/movies/{id}/credits/{workId}`, or by credits sync, which links an existing credit in place), and the credit reads return it. A film credit is identified by its movie character, like a game credit by its game character: the duplicate guard, the duplicate finder, both merges, the credit link and the editor save take the role from the movie character when there is one (credits without one are unchanged), so one voice actor can voice two roles that share a name and cannot hold the same role twice. Merging credits or voice actors keeps the link.
