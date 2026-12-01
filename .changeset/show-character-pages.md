---
"@app/website": minor
---

Give show roles the pages film and game roles have. `/characters/<id>` lists the shows whose show characters are linked to the character, with the TMDB poster, title and year in the visitor's language and the voice actors credited for each role (a TMDB outage keeps the show and its credits), and character search counts show roles. The show page's cast cards open the character page of a linked role (admins reach the role page of an unlinked one), `/character/show/<id>` is the show role page with the same link panel as game and film roles (`/api/show-characters/{id}/character`), and the global page's role links open the role page of the right medium.
