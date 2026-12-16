---
"@app/website": minor
---

Make big voice actor pages cheaper to rebuild. Provider data (titles, posters, release dates) is now cached per voice actor and completed one title at a time: adding a work fetches that title only instead of every title again, and an entry older than a week is served at once while it refreshes in the background. Concurrent requests for the same voice actor share one provider fan-out. The TMDB client also stops serializing each payload a second time for its outage fallback.
