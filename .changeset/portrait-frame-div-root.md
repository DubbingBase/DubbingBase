---
"@app/website": patch
---

Render the shared portrait frame as a `div` instead of a `span`, so the placeholder and overlay badges it contains are valid HTML on the voice actor and character pages (fixes the html-validate failures in the e2e jobs).
