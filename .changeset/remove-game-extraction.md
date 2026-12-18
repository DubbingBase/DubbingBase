---
"@app/website": minor
---

Remove the Wikipedia scan and credit extraction for video games: only movies and shows are scanned now. The game branches of the queue worker, the IGDB scan and extraction services, `/api/prepare_game`, the game page's request and "extract dubbing credits" controls, the page-visit queueing of games and the Wikidata-by-IGDB-id lookup are deleted. A game request still waiting in the queue is closed by the worker as an invalid payload, and `/api/media-queue` only accepts movie, tv, season and episode. Game pages, their characters and the manual credit editor are unchanged.
