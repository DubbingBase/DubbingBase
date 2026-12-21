---
"@app/supabase": patch
---

Stop the contribution consensus from applying Wikipedia credit reviews on an administrator's behalf. A decided review now stays open with a "Waiting for an administrator" note for the admin queue, the winning voters are still credited, and the `private.contribution_consensus_actor` table (and its production setup step) is dropped.
