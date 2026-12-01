---
"@app/website": minor
---

Show films on the global character page and give film roles the pages game roles have. `/characters/<id>` lists the films whose movie characters are linked to the character, with the TMDB poster, title and year in the visitor's language and the voice actors credited for each role (a TMDB outage keeps the film and its credits), and character search counts movie roles. The film page's cast cards open the character page of a linked role, `/character/movie/<id>` is the film role page with the same link panel as game roles (`/api/movie-characters/{id}/character`), and the global page's role links open the role page of the right medium.
