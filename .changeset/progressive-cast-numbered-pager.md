---
"@app/website": patch
"@app/shared-logic": patch
---

Unify all paginated grids and tables across the website onto a single progressive "Show more" pattern (`ProgressiveResponsiveGrid` and `ShowMoreButton`), removing `PaginatedResponsiveGrid` and `PaginationControls`. Voice actor grouped filmographies now load whole actor groups (placing identified actors ahead of unresolved credits, sorting works by vote count by default) with a single outer "Show more" button, use the most popular dubbed media as the hero backdrop, place a compact claim-profile pill in the hero top-right, polish sticky group headers and cards, and unify all details action-bar controls onto `DetailsActionButton`.
