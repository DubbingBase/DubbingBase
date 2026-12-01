---
"@app/website": patch
"@app/shared-logic": patch
---

Rebuild the global character page on the shared media details layout: game backdrop and cover art, character portrait, species, IGDB and Wikidata links, per-title platforms and release year, and cast tiles with voice actor photos, verification badges, language and studio links.

Game role pages are now an admin surface: visitors are redirected to the global character page (or the game when the role is not linked yet), and admins open a role with `?manage=1` from a "Role page" chip that only they see.

Game page cast cards now link linked roles to the character's page across titles; roles that are not linked have no public page.
