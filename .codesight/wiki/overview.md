# dubbing-base-monorepo — Overview

> **Navigation aid.** This article shows WHERE things live (routes, models, files). Read actual source files before implementing new features or making changes.

**dubbing-base-monorepo** is a typescript project built with nuxt, organized as a monorepo.

**Workspaces:** `@app/website` (`apps/website`), `@app/supabase` (`packages/database`), `@app/locales` (`packages/locales`), `@app/shared-logic` (`packages/shared-logic`)

## Scale

116 API routes · 39 database models · 156 UI components · 173 library files · 15 middleware layers · 53 environment variables

## Subsystems

- **[[characterId].patch](./[characterid].patch.md)** — 1 routes — touches: auth
- **[[gameId].get](./[gameid].get.md)** — 1 routes — touches: auth
- **[[gameId].put](./[gameid].put.md)** — 1 routes — touches: auth
- **[[id].delete](./[id].delete.md)** — 1 routes — touches: auth, db, cache
- **[[id].get](./[id].get.md)** — 13 routes — touches: auth, cache
- **[[id].patch](./[id].patch.md)** — 2 routes — touches: auth
- **[[id].put](./[id].put.md)** — 1 routes — touches: auth
- **[[projectId].get](./[projectid].get.md)** — 1 routes
- **[[projectId].patch](./[projectid].patch.md)** — 1 routes — touches: auth
- **[[workId].get](./[workid].get.md)** — 1 routes
- **[[workId].patch](./[workid].patch.md)** — 1 routes — touches: auth
- **[Admin](./admin.md)** — 7 routes — touches: auth, queue, cache
- **[Career-grid.get](./career-grid.get.md)** — 1 routes
- **[Cast-order.get](./cast-order.get.md)** — 1 routes
- **[Cast-order.put](./cast-order.put.md)** — 1 routes — touches: auth
- **[Character-portraits.get](./character-portraits.get.md)** — 1 routes — touches: cache
- **[Character.post](./character.post.md)** — 3 routes — touches: auth
- **[Character.put](./character.put.md)** — 5 routes — touches: auth
- **[Characters.get](./characters.get.md)** — 2 routes
- **[Characters.post](./characters.post.md)** — 1 routes — touches: auth
- **[Count-voice-actor-works.post](./count-voice-actor-works.post.md)** — 1 routes
- **[Credit.put](./credit.put.md)** — 1 routes — touches: auth, upload
- **[Credits.get](./credits.get.md)** — 1 routes
- **[Dashboard-stats.get](./dashboard-stats.get.md)** — 1 routes — touches: auth
- **[Delete_user.post](./delete_user.post.md)** — 1 routes — touches: auth
- **[Detail-collections.get](./detail-collections.get.md)** — 1 routes
- **[Docs.get](./docs.get.md)** — 1 routes
- **[Duplicate-candidates.get](./duplicate-candidates.get.md)** — 1 routes
- **[Entity-history.get](./entity-history.get.md)** — 1 routes — touches: auth
- **[Find_duplicate_voice_actors.get](./find_duplicate_voice_actors.get.md)** — 1 routes — touches: auth
- **[Game-characters.post](./game-characters.post.md)** — 1 routes — touches: auth
- **[Games.get](./games.get.md)** — 1 routes — touches: cache
- **[Get-random-task.get](./get-random-task.get.md)** — 1 routes
- **[Get-random-task.post](./get-random-task.post.md)** — 1 routes — touches: auth
- **[Get-studio-details.get](./get-studio-details.get.md)** — 1 routes
- **[Health.get](./health.get.md)** — 1 routes
- **[Home-stats.get](./home-stats.get.md)** — 1 routes
- **[Index.get](./index.get.md)** — 9 routes — touches: db, auth, cache
- **[Index.post](./index.post.md)** — 4 routes — touches: auth, db, cache, email
- **[Internal-media-create.post](./internal-media-create.post.md)** — 1 routes — touches: auth
- **[Internal-media-credits.get](./internal-media-credits.get.md)** — 1 routes
- **[Link-user-voice-actor.post](./link-user-voice-actor.post.md)** — 1 routes — touches: auth
- **[Link-voice-actor.post](./link-voice-actor.post.md)** — 1 routes — touches: auth
- **[List-voice-actors.get](./list-voice-actors.get.md)** — 1 routes
- **[List_users.get](./list_users.get.md)** — 1 routes — touches: auth
- **[Media-catalog.get](./media-catalog.get.md)** — 1 routes — touches: db
- **[Media-queue.post](./media-queue.post.md)** — 1 routes — touches: auth, queue
- **[Merge-preview.post](./merge-preview.post.md)** — 1 routes
- **[Merge.post](./merge.post.md)** — 1 routes — touches: auth
- **[Movies.get](./movies.get.md)** — 1 routes — touches: cache
- **[Openapi.json.get](./openapi.json.get.md)** — 1 routes
- **[Picture.post](./picture.post.md)** — 1 routes — touches: auth, upload
- **[Prepare-trending-media.post](./prepare-trending-media.post.md)** — 1 routes — touches: auth, queue
- **[Prepare_game.post](./prepare_game.post.md)** — 1 routes — touches: auth
- **[Process-media-queue.post](./process-media-queue.post.md)** — 1 routes — touches: auth, cache, queue
- **[Recent-voice-actors.get](./recent-voice-actors.get.md)** — 1 routes
- **[Revert-history-entry.post](./revert-history-entry.post.md)** — 1 routes — touches: auth, db
- **[Revert-task.post](./revert-task.post.md)** — 1 routes — touches: auth, db
- **[Save-dubbing-project.post](./save-dubbing-project.post.md)** — 1 routes — touches: auth
- **[Save-metadata.post](./save-metadata.post.md)** — 1 routes — touches: auth
- **[Save-studio.post](./save-studio.post.md)** — 1 routes — touches: auth
- **[Save-toy-metadata.post](./save-toy-metadata.post.md)** — 1 routes — touches: auth
- **[Search-voice-actors.get](./search-voice-actors.get.md)** — 1 routes
- **[Shows.get](./shows.get.md)** — 1 routes — touches: cache
- **[Sitemap.xml](./sitemap.xml.md)** — 1 routes
- **[Sitemaps](./sitemaps.md)** — 2 routes
- **[Submit-task.post](./submit-task.post.md)** — 1 routes — touches: auth, db, upload
- **[Submit-user-report.post](./submit-user-report.post.md)** — 1 routes — touches: auth, db
- **[Sync.post](./sync.post.md)** — 2 routes — touches: auth
- **[Top-contributors.get](./top-contributors.get.md)** — 1 routes
- **[Top-voice-actors.get](./top-voice-actors.get.md)** — 1 routes
- **[Unlink-user-voice-actor.post](./unlink-user-voice-actor.post.md)** — 1 routes — touches: auth
- **[Update-voice-actor.post](./update-voice-actor.post.md)** — 1 routes — touches: auth, cache, upload
- **[Update_user_role.post](./update_user_role.post.md)** — 1 routes — touches: auth
- **[Upload-profile-picture.post](./upload-profile-picture.post.md)** — 1 routes — touches: auth, upload
- **[Voice-actor-picture-credit.post](./voice-actor-picture-credit.post.md)** — 1 routes — touches: auth
- **[Voice-actors.get](./voice-actors.get.md)** — 1 routes

**Database:** unknown, 39 models — see [database.md](./database.md)

**UI:** 156 components (vue) — see [ui.md](./ui.md)

**Libraries:** 173 files — see [libraries.md](./libraries.md)

## High-Impact Files

Changes to these files have the widest blast radius across the codebase:

- `apps/website/server/utils/db/client.ts` — imported by **99** files
- `apps/website/server/utils/auth-handlers.ts` — imported by **41** files
- `apps/website/server/utils/index.ts` — imported by **33** files
- `apps/website/server/utils/api-v1/define.ts` — imported by **33** files
- `apps/website/server/utils/api-v1/errors.ts` — imported by **30** files
- `apps/website/server/utils/api-v1/voice-actors.ts` — imported by **22** files

## Required Environment Variables

- `CI` — `playwright.config.ts`
- `DISCORD_ADMIN_WEBHOOK_LOG_URL` — `.env.example`
- `DISCORD_CHECK_WEBHOOK_URL` — `apps/website/server/utils/notifications/discord.ts`
- `DISCORD_DISCOVERY_WEBHOOK_URL` — `apps/website/server/utils/notifications/discord.ts`
- `DISCORD_EXTRACT_WEBHOOK_URL` — `apps/website/server/utils/notifications/discord.ts`
- `DISCORD_NOTIFY_ROUTINE` — `apps/website/server/utils/notifications/discord.ts`
- `DISCORD_WEBHOOK_CHECK_URL` — `apps/website/server/utils/notifications/discord.ts`
- `DISCORD_WEBHOOK_DISCOVERY_URL` — `apps/website/server/utils/notifications/discord.ts`
- `DISCORD_WEBHOOK_EXTRACT_URL` — `apps/website/server/utils/notifications/discord.ts`
- `DISCORD_WEBHOOK_URL` — `apps/website/server/utils/notifications/discord.ts`
- `DISCORD_WEBHOOK_URL_1` — `apps/website/server/utils/notifications/discord.ts`
- `DISCORD_WEBHOOK_URL_2` — `apps/website/server/utils/notifications/discord.ts`
- _...23 more_

---
_Back to [index.md](./index.md) · Generated 2026-12-03_