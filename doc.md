Apply production migrations through the CI/CD deployment workflow. Do not run `supabase db push` directly.

`mise run db-reset` builds the local schema from migrations without production data. `dubbing_projects.language` is non-null text constrained by the supported regional-code set in `public.is_valid_dubbing_language(text)`. Shared TypeScript uses the same supported-code list at request boundaries; this is a product-supported list, not a full CLDR/IANA registry.

For a production-backed local refresh of the database and Storage files, run `mise run pull-production` with the production credentials `SUPABASE_DB_PASSWORD` and `SUPABASE_ACCESS_TOKEN` in the environment. It only reads production and writes only to local Supabase. It runs `packages/database/production-refresh.sh`, which takes about 35 seconds and prints the elapsed time of each step:

1. Reset the local schema with `supabase db reset --version`, up to the newest migration that is both in the branch and on `origin/main`: production's version after a normal deploy. The reset is the slow step, so it starts at once.
2. Meanwhile, link production and take a compressed `pg_dump --format=custom --data-only` of `public` and `auth` (without sessions, tokens and logs) plus `supabase_migrations`, so the dump records its own schema version. Storage objects download at the same time.
3. If the dump's version differs from the guess, reset again to it. If production runs a migration the branch does not have, stop and ask to update the branch from main.
4. Load the dump in one transaction, with triggers and foreign-key checks off, after emptying the dumped tables. Storage objects upload at the same time.
5. Apply the branch's migrations that production does not have yet, on top of the data, so a column-changing migration can be rehearsed against real data.

Storage objects are cached by ETag in the ignored `packages/database/supabase/.storage-cache/`, so later refreshes download only changed files. Host PostgreSQL client tools (`pg_dump`, `pg_restore`, `psql`) at least as new as production's major version are required.

The linked production database has not yet applied the regional mapping migration. Do not run `pull-production` until that migration has been deployed through CI/CD, because current production project rows still use legacy codes rejected by the final local CHECK. Until then, use `mise run db-reset` and SQL fixtures for local validation.
