---
"@app/website": minor
"@app/supabase": minor
---

Public API: `PUT /games/{id}/characters/{characterId}/character` links a game character to a DubbingBase character, moves it, or unlinks it (`character_id`), or creates a DubbingBase character and links it in one step (`create_character`). It needs the `characters:update` scope, is audited as made through the API, and a retry with the same `Idempotency-Key` returns the original result. Adds the `api_set_game_character_character` and `api_create_character_for_game_character` database functions.
