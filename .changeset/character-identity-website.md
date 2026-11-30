---
"@app/website": minor
"@app/shared-logic": minor
"@app/supabase": patch
---

Add the global character page at `/characters/<id>` with the character's appearances grouped by game (including roles with no credits), admin actions to link, move, unlink and create characters from a game role page, and admin editing of a character's default and localized names. Linking a game credit now stops with a conflict when an unlinked credit with the same performer and role name already exists, so it can be linked in place.
