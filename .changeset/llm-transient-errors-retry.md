---
"@app/website": patch
---

Retry Wikipedia credit extraction when Gemini is overloaded or unreachable (5xx, timeouts, network errors) instead of archiving the import as failed on the first attempt.
