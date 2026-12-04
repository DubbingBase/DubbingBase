---
"@app/website": patch
---

Keep Japanese preview images under a second on a cold render. The first render of each new Japanese title fetched a Noto Sans JP subset from Google Fonts (two round trips, 135 to 560 ms on the VPS); a Noto Sans JP Bold subset covering kana and every JIS X 0208 character now ships with the Node build and is used when it covers the text, with the network fetch kept as the fallback for other characters and scripts. The card's backdrop is also drawn only over its right 60%, where it is visible (it was covered by the scrim elsewhere), which cuts rasterising time, and the server renders the home card in English and Japanese once at start-up so the first visitor after a deploy does not wait for the fonts to be parsed.
