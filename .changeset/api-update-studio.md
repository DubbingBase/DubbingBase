---
"@app/website": minor
"@app/supabase": minor
---

Public API: `PATCH /api/v1/studios/{id}` edits a studio with the fields of `POST /studios`, changing only those sent (`null` empties one, social links are merged). It needs the administrator-only `studios:update` scope, refuses a rename onto another studio's name with `409 duplicate_candidate`, and is audited and replayable through `Idempotency-Key`.
