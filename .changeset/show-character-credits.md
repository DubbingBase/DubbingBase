---
"@app/website": minor
"@app/supabase": minor
---

Link show credits to show characters and identify them by role. A credit can carry `show_character_id` (set by `PATCH /api/v1/shows/{id}/credits/{workId}`, or by credits sync, which links an existing credit in place), and the credit reads return it. A show credit is identified by its show character like film and game credits are by theirs: the duplicate guard, the duplicate finder, both merges, the credit link and the editor save take the role from `work_credit_role_key`, which now has four arguments (credits without a role keep their name key), so one voice actor can voice two roles that share a name and cannot hold the same role twice. `create_voice_actor_work_link` takes the show character as a trailing optional argument and replaces the movie-only overload.
