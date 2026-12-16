---
"@app/website": minor
---

Make big voice actor pages load faster. Provider data (titles, posters, release dates) is now cached per voice actor and completed one title at a time: adding a work fetches that title only instead of every title again, and an entry older than a week is served at once while it refreshes in the background. The page answers after at most 1.5 seconds with what is ready; the remaining titles keep loading on the server and the browser fetches them a moment later, so a cold page no longer waits for every provider call. A partial page is never stored in the shared HTML cache. The TMDB client also stops serializing each payload a second time for its outage fallback.
