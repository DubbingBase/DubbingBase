---
"@app/website": minor
"@app/supabase": minor
---

Public API: `GET /api/v1/studios/{id}` returns a whole studio (`credits:read`). `PATCH /api/v1/studios/{id}` edits a studio with the fields of `POST /studios`, changing only those sent (`null` empties one, social links are merged). Neither route accepts `logo_url` any more: a logo is only uploaded, with its credit, through `POST /studios/{id}/logo`. `PATCH` needs the administrator-only `studios:update` scope, refuses a rename onto another studio's name with `409 duplicate_candidate`, and is audited and replayable through `Idempotency-Key`.
