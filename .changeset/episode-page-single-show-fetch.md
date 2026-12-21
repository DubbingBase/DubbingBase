---
"@app/website": patch
---

Load the show once when a season or episode page is rendered on the server. The show page and its nested pages share one request key, but the nested page fetched the show again, so every episode render made five TMDB calls instead of three. The TMDB call log now also names the route and what is appended to it.
