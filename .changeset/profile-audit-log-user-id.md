---
"@app/website": patch
---

Fix the profile audit log and the contribution task reset reading `user.value.id`, which does not exist on the Supabase JWT claims. The profile queried `audit_logs` with `user_id=eq.undefined` (HTTP 400) and always showed an empty history; both now use the claim subject (`sub`).
