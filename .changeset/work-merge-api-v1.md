---
"@app/website": minor
"@app/supabase": minor
---

Add duplicate credit merging to the public API v1: `GET /api/v1/duplicate-credits` lists duplicate groups and `POST /api/v1/duplicate-credits/merge` merges one through the same atomic function as the admin page. Add `DELETE /api/v1/{type}/{id}/credits/{workId}`. The admin duplicate-credit page and the API share one scan, merge and delete implementation. Merging and deleting need the new `credits:merge` and `credits:delete` token scopes (migration included; existing tokens are unchanged). Deleting a credit now also deletes its votes and keeps them in the audit entry; before, a credit with votes could not be deleted.
