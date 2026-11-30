---
"@app/supabase": minor
---

Add the global `characters` table, a nullable `game_characters.character_id` link, and admin-only audited functions to create a character for a role, link, move or unlink a role, and edit a character's names. The migration is additive and compatible with the currently deployed website.
