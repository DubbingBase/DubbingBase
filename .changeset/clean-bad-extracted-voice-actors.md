---
"@app/supabase": patch
---

Remove the junk voice actors the credit extraction imported before it rejected them (placeholders such as `null` and `Inconnu`, characters or cut table cells written as names, a character copied into both name fields), with their credits. Only never-reviewed automatic imports are deleted, and a voice actor with a TMDB or Wikidata id, a bio, a picture, a subscription, a user link or a crew role is kept. Names with HTML entities are decoded, or their credits moved to the voice actor that already has the decoded name.
