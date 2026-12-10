---
"@app/website": minor
---

Add `DELETE /api/v1/projects/{projectId}` to the public API. It removes an empty dubbing project (a language left with no credits, crew or attachments, for example after its credits were deleted) and needs the `credits:delete` scope, which only administrators can hold. A project that still holds credits, crew or attachments is refused with `409 project_not_empty`. The deleted project is kept in the audit log, and a retry with the same `Idempotency-Key` returns the original receipt.
