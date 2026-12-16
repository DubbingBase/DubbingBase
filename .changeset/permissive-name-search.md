---
"@app/website": minor
"@app/supabase": minor
---

Make the search of voice actors and characters permissive: it ignores case, accents and punctuation, finds a full name across first and last name in any order, and tolerates typos (pg_trgm and fuzzystrmatch, ranked exact > prefix > contains > Levenshtein > trigram only). Adds the `search_voice_actors` and `search_characters` database functions with trigram indexes, used by the global search, the voice actor autocomplete, the voice actor directory search and the character search. Also indexes `work.dubbing_project_id`, `dubbing_projects.studio_id` and `wikipedia_credit_review.work_id`, which were scanned sequentially on lookups and on foreign-key checks when a project or a work is deleted.
