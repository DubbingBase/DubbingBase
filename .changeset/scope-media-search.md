---
"@app/website": patch
"@app/shared-logic": patch
---

Search the selected media category directly. Run submitted searches and category changes immediately while keeping the debounce for typing.

Cache provider matches in the Node SQLite store for 24 hours and preload available movie, show, game, audiobook, and podcast matches. Remove studio names from search cards so Movies and Shows can open from cache without a background lookup.

Keep matches from either TMDB page when the other page fails. Report per-source and total timing for All searches.

Give All a shared 750 ms provider deadline and a shorter typing debounce. Show one ranked list of completed matches and let users search slow categories directly. Request only the Open Library fields used by audiobook search.

Use the selected category when searching for a work to link from the voice actor editor.
