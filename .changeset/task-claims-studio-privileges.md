---
"@app/supabase": patch
---

Fix contribution tasks failing with "Unable to load a task": claiming and submitting studio tasks failed for the service role since studio writes were restricted, so the claim and submission functions now run as their owner (still executable by the service role only).
