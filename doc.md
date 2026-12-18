Apply production migrations through the CI/CD deployment workflow. Do not run `supabase db push` directly.

`mise run db-reset` builds the local schema from migrations without production data. `dubbing_projects.language` is non-null text constrained by the supported regional-code set in `public.is_valid_dubbing_language(text)`. Shared TypeScript uses the same supported-code list at request boundaries; this is a product-supported list, not a full CLDR/IANA registry.

For a production-backed local refresh of the database and Storage files, run `mise run pull-production` with the production credentials `SUPABASE_DB_PASSWORD` and `SUPABASE_ACCESS_TOKEN` in the environment. It only reads production and writes only to local Supabase. It runs `packages/database/production-refresh.sh` and prints the elapsed time for each step.

1. Link production to pin service versions. Reuse the running worktree stack when the pins are unchanged; when they change, destroy and recreate the worktree stack (the refresh replaces its data anyway). If a stack must start, start only the services needed for the refresh while the database dump and Storage downloads run.
2. Take a compressed data-only dump of the public schema, `auth.users`, `auth.identities`, and the application migration history. Hosted Auth provider configuration, sessions, and MFA state are excluded.
3. Check that the local Auth schema accepts the archive’s account columns. Reuse the local application schema when its migration history matches the archive exactly. Otherwise reset it to the archive’s checkpoint. If the checkpoint is missing from this branch, update from main before retrying.
4. Load the data in one transaction, with triggers and foreign-key checks off, after emptying the dumped tables. Apply the branch’s newer migrations on top of it.
5. Create or update the configured local Storage buckets before restoring the cached objects.

After an interrupted restore, run `mise run pull-production -- --from-cache` to retry using the existing database archive and Storage index. This still replaces local data and does not contact production.

Storage objects are cached by ETag in the ignored `packages/database/supabase/.storage-cache/`, so later refreshes download only changed files. Host PostgreSQL client tools (`pg_dump`, `pg_restore`, `psql`) at least as new as production's major version are required.

If production has yet to apply a data migration required by the branch, use the [migration checkpoint rehearsal](docs/release-pipeline.md) to verify it against the earlier schema.
