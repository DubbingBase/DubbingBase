---
"@app/supabase": patch
---

Keep production-only Auth configuration out of local refresh archives and check account schema compatibility before resetting local data. Reuse a running local stack or start only the services required for the refresh. Migrate the local email and SMS Auth settings to their supported keys. Support retrying from the cached archive and skip the Docker reset when the local migration history already matches. Seed the local Storage buckets before uploading cached objects. Recreate the local stack when production's service pins change, so a volume migrated by a newer service cannot block the refresh. Stop loading the ignored local `seed.sql` on every fresh stack start, since a stale copy conflicts with newer migrations.
