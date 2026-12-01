---
"@app/website": minor
"@app/supabase": minor
---

Add movie characters: the per-title roles of a film, in their own `movie_characters` table, linked to DubbingBase characters like game characters are. `POST /api/v1/movies/{id}/characters`, `PATCH /api/v1/movies/{id}/characters/{characterId}` and `PUT /api/v1/movies/{id}/characters/{characterId}/character` work like the game endpoints (link, move, unlink with `null`, or `create_character`), and `PUT /api/v1/movies/{id}/cast/{castId}/character` does the same from a TMDB `cast_id` after checking that the entry belongs to the movie. Credits are untouched, retries with the same `Idempotency-Key` replay the result, and `GET /api/v1/movies/{id}/characters` returns each movie character with its `character_id` and `tmdb_cast_id`.
