---
"@app/shared-logic": patch
"@app/website": patch
---

Fix and extend the JSON-LD structured data: movie and show casts are now plain `Person` lists instead of invalid `PerformanceRole` entries, empty values are omitted, and the voice actor profile adds biography, birth date, nationality and `sameAs` links. Home page URLs carry the locale prefix, and detail pages (games, audiobooks, podcasts, studios, seasons, episodes, characters, advertisements, toys), the About page and every listing (as a `CollectionPage` with an `ItemList` of the first page) gain structured data with breadcrumbs. No page emits JSON-LD while its entity is loading or missing.

Meta descriptions and titles are now shortened by one helper that cuts at a word boundary and ends with "…", the Open Graph locale comes from the shared locale list, image meta tags are left out when a page has no image, and movie, series, game and studio pages use singular fallback titles (new `seo.movieTitleFallback`, `seo.showTitleFallback`, `seo.gameTitleFallback` and `seo.studioTitleFallback` strings in English, French, Spanish and Japanese).

Every JSON-LD node is now typed with `schema-dts`, so the compiler rejects a property its schema.org type does not have (this removed the Google-only `query-input` from the home page search action). A test expands the JSON-LD of one page per type against a pinned copy of the schema.org context, with no network access, and fails on any term schema.org does not define.
