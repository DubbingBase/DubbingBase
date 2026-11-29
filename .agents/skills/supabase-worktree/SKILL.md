---
name: supabase-worktree
description: Set up, verify, troubleshoot, or clean up DubbingBase’s isolated Supabase Docker stacks and Nuxt websites in Git worktrees. Use for worktree lifecycle changes, wrong-stack connections, local CLI upgrades, and concurrent resource measurements.
---

# Supabase worktrees

## Start and identify a stack

- From the target worktree root, use `mise run website` for Nuxt plus Supabase or `mise run backend` for Supabase alone. The workspace pins the CLI. Use its `pnpm exec supabase` from `packages/database` for direct CLI operations.
- Docker, on-demand image preparation, and lazy service startup are part of the local workflow. Supabase assigns ports using the project path, Git branch, and optional stack name. Use `pnpm exec supabase stack list` to identify stacks by those fields and `pnpm exec supabase stack logs` to inspect startup.
- From the worktree root, use `node scripts/local-supabase.mjs db-port` for the local database port. For a SQL query, follow [query-db](../query-db/SKILL.md). The launcher reads the API URL and credentials from status and scopes auth cookies by API port because browsers share cookies across localhost website ports. Doppler supplies external service settings.
- When a stack is running but discovery fails, compare the startup and status working directories, branch, `SUPABASE_HOME`, and `SUPABASE_STACK`. Those two variables must reach status lookup while hosted URL and key overrides stay filtered. Avoid printing or saving the raw status environment. Use the default stack in a disposable worktree for reset and migration tests, since database subcommands have different named-stack targeting rules.

## Verify isolation and clean up

- For isolation changes, start two disposable Git worktrees. Record their stack IDs and distinct API and database ports. Use different synthetic seed markers and verify that each Nuxt `/supabase` proxy reads its own marker. Keep fixture files ignored and keep credentials in memory.
- Verify the target before a reset. `mise run db-reset` replays migrations without the optional seed, so a synthetic probe can establish that the reset changed only the target database. Confirm the peer remains queryable after stopping or destroying the target. For shutdown changes, send the signal directly to the launcher and check that the Nuxt socket closes and its process group exits.
- Run `mise run backend-stop` before removing a worktree or switching branches. Use the same branch, path, and selectors to restart with its data and ports. `pnpm exec supabase stack destroy` permanently deletes the selected disposable stack. Before destroying, match its ID and root against the stack list. Avoid global cleanup commands when other worktrees are running.
- For a CLI upgrade, check the migration guide and verify the database CI job, including generated types, on a fresh local stack. Follow the [README’s legacy data transfer path](../../../README.md#moving-data-from-the-previous-local-stack) for data held by the previous engine. Use [production-backed-local-refresh](../production-backed-local-refresh/SKILL.md) only when the user explicitly requests a production-backed local refresh.

## Measure concurrent capacity

- Distinguish Nuxt development servers from built Node servers. Record whether builds overlap, whether every requested server stayed up, and how many requests succeeded. A built-server sample cannot establish dev-server capacity.
- Measure idle after lazy services settle, then use a modest concurrent workload that includes a database-backed route. Check responses before sampling and report the request mix, duration, throughput, and failures.
- Attribute Docker containers by their stack labels. Include the Supabase supervisor and Nuxt processes in addition to Docker stats. Record host available memory and swap, and express CPU as a percentage of one core or of the whole host. Identify shared Docker overhead and swapped pages when they are excluded from the totals. Clean up the measurement stacks and servers afterward.
