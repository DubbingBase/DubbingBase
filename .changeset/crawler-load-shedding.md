---
"@app/website": patch
---

Stop retrying TMDB timeouts, which doubled provider calls during an outage, and give the deploy health check three minutes.
