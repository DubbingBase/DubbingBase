---
"@app/website": minor
---

Public API: `GET /api/v1/studios` lists dubbing studios (`id`, `name`, `country`, `city`, `website_url`) by ascending id, with `q` name search, `limit` (up to 100) and `after`/`next_cursor` paging. It needs `credits:read` and gives the `studio_id` that `PATCH /projects/{projectId}` expects, which could not be looked up before.
