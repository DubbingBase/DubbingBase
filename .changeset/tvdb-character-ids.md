---
"@app/website": minor
"@app/supabase": minor
---

Give movie and show roles a TVDB character id, the way game roles carry an IGDB character id. A role can carry `tvdb_character_id` (set when it is registered with `POST /api/v1/{movies|shows}/{id}/characters`, or later with the references call), `GET .../characters` returns it, one TVDB character belongs to at most one role of a title, and the project editors store the TVDB character TVDB lists for a new role's row when the lookup finds one. The film and show role pages show the TVDB id, and the global character page links each role to its TVDB character page.
