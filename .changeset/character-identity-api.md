---
"@app/website": patch
---

Public API: `POST /{type}/{id}/credits/sync` now refuses a credit with a `game_character_id` when the voice actor already has an unlinked credit with the same role name, returning 409 `unlinked_credit_exists` with that credit's URL so it is linked in place with PATCH instead of duplicated. `GET /{type}/{id}/characters` returns `character_id`, the DubbingBase character a game role belongs to across titles.
