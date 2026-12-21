---
"@app/website": patch
---

Stop a Wikipedia scan from failing on every retry when a media has no poster, Wikidata id or page title: the missing values are now left out of the scan metadata instead of being sent as null, which the queue function rejects with "Scan metadata fields have invalid types". Character portraits also follow merged Wikidata items (they answered "unresolved-redirect" and lost the TVDB mapping) and remember a TVDB id that TVDB does not know (404) instead of asking again on every visit.
