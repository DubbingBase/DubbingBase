---
"@app/website": minor
"@app/supabase": minor
---

Add show characters: the per-title roles of a TV show, in their own `show_characters` table, linked to DubbingBase characters like game and movie characters are. The character endpoints under `/api/v1/{type}/{id}/characters` take `shows` (register with `tmdb_credit_id`, set references, link, move, unlink with `null`, or `create_character`), and `PUT /api/v1/shows/{id}/cast/{creditId}/character` does the same from a TMDB `credit_id` of the show's aggregate credits after checking that the credit belongs to the show. Credits are untouched, retries with the same `Idempotency-Key` replay the result, and `GET /api/v1/shows/{id}/characters` returns each show character with its `character_id` and `tmdb_credit_id`.
