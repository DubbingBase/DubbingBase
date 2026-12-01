# Dependency Graph

## Most Imported Files (change these carefully)

- `apps/website/server/utils/db/client.ts` — imported by **94** files
- `apps/website/server/utils/auth-handlers.ts` — imported by **38** files
- `apps/website/server/utils/index.ts` — imported by **33** files
- `apps/website/server/utils/api-v1/define.ts` — imported by **28** files
- `apps/website/server/utils/api-v1/errors.ts` — imported by **24** files
- `apps/website/server/utils/cache/index.ts` — imported by **20** files
- `apps/website/server/utils/api-v1/voice-actors.ts` — imported by **19** files
- `apps/website/server/utils/game-character-validation.ts` — imported by **16** files
- `apps/website/server/utils/api-v1/tokens.ts` — imported by **16** files
- `apps/website/server/utils/api-v1/credits.ts` — imported by **16** files
- `apps/website/shared/api-scopes.ts` — imported by **15** files
- `apps/website/server/utils/api-v1/media.ts` — imported by **15** files
- `apps/website/server/utils/character-identity.ts` — imported by **11** files
- `packages/shared-logic/src/types/index.ts` — imported by **11** files
- `apps/website/server/utils/db/queries.ts` — imported by **10** files
- `apps/website/server/utils/media-request.ts` — imported by **10** files
- `apps/website/server/utils/services/media.ts` — imported by **10** files
- `apps/website/server/utils/auth.ts` — imported by **10** files
- `apps/website/server/utils/cache/http.ts` — imported by **9** files
- `apps/website/server/utils/narrow.ts` — imported by **9** files

## Import Map (who imports what)

- `apps/website/server/utils/db/client.ts` ← `apps/website/server/api/admin/queue/clear.post.ts`, `apps/website/server/api/admin/queue/item.delete.ts`, `apps/website/server/api/admin/queue.get.ts`, `apps/website/server/api/admin/work-duplicates/merge.post.ts`, `apps/website/server/api/admin/work-duplicates.get.ts` +89 more
- `apps/website/server/utils/auth-handlers.ts` ← `apps/website/server/api/admin/queue/clear.post.ts`, `apps/website/server/api/admin/queue/item.delete.ts`, `apps/website/server/api/admin/queue.get.ts`, `apps/website/server/api/admin/work-duplicates/merge.post.ts`, `apps/website/server/api/admin/work-duplicates.get.ts` +33 more
- `apps/website/server/utils/index.ts` ← `apps/website/server/api/actor/[id].get.ts`, `apps/website/server/api/advertisement/[id].get.ts`, `apps/website/server/api/audiobook/[id].get.ts`, `apps/website/server/api/career-grid.get.ts`, `apps/website/server/api/character/[source]/[id].get.ts` +28 more
- `apps/website/server/utils/api-v1/define.ts` ← `apps/website/server/api/v1/[type]/[id]/cast/[castId]/character.put.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.get.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.put.ts`, `apps/website/server/api/v1/[type]/[id]/characters/[characterId]/character.put.ts`, `apps/website/server/api/v1/[type]/[id]/characters/[characterId].patch.ts` +23 more
- `apps/website/server/utils/api-v1/errors.ts` ← `apps/website/server/api/v1/[type]/[id]/cast/[castId]/character.put.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.get.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.put.ts`, `apps/website/server/api/v1/[type]/[id]/characters/[characterId]/character.put.ts`, `apps/website/server/api/v1/[type]/[id]/characters/[characterId].patch.ts` +19 more
- `apps/website/server/utils/cache/index.ts` ← `apps/website/server/utils/api/igdb.test.ts`, `apps/website/server/utils/api/igdb.ts`, `apps/website/server/utils/api/openlibrary.test.ts`, `apps/website/server/utils/api/openlibrary.ts`, `apps/website/server/utils/api/podcast.test.ts` +15 more
- `apps/website/server/utils/api-v1/voice-actors.ts` ← `apps/website/server/api/v1/[type]/[id]/cast/[castId]/character.put.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.get.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.put.ts`, `apps/website/server/api/v1/[type]/[id]/characters/[characterId]/character.put.ts`, `apps/website/server/api/v1/[type]/[id]/characters/[characterId].patch.ts` +14 more
- `apps/website/server/utils/game-character-validation.ts` ← `apps/website/server/api/characters/[id].get.ts`, `apps/website/server/api/characters/[id].patch.ts`, `apps/website/server/api/characters.get.ts`, `apps/website/server/api/game-cast-order/[gameId].get.ts`, `apps/website/server/api/game-cast-order/[gameId].put.ts` +11 more
- `apps/website/server/utils/api-v1/tokens.ts` ← `apps/website/server/api/tokens/index.post.ts`, `apps/website/server/utils/api-tests/cast-order.test.ts`, `apps/website/server/utils/api-tests/character-link-api.test.ts`, `apps/website/server/utils/api-tests/credits-sync-link.test.ts`, `apps/website/server/utils/api-tests/movie-characters-api.test.ts` +11 more
- `apps/website/server/utils/api-v1/credits.ts` ← `apps/website/server/api/v1/[type]/[id]/cast/[castId]/character.put.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.get.ts`, `apps/website/server/api/v1/[type]/[id]/cast-order.put.ts`, `apps/website/server/api/v1/[type]/[id]/characters/[characterId]/character.put.ts`, `apps/website/server/api/v1/[type]/[id]/characters/[characterId].patch.ts` +11 more
