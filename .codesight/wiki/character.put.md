# Character.put

> **Navigation aid.** Route list and file locations extracted via AST. Read the source files listed below before implementing or modifying this subsystem.

The Character.put subsystem handles **5 routes** and touches: auth.

## Routes

- `PUT` `/api/game-characters/:id/character` params(id) [auth]
  `apps/website/server/api/game-characters/[id]/character.put.ts`
- `PUT` `/api/movie-characters/:id/character` params(id) [auth]
  `apps/website/server/api/movie-characters/[id]/character.put.ts`
- `PUT` `/api/show-characters/:id/character` params(id) [auth]
  `apps/website/server/api/show-characters/[id]/character.put.ts`
- `PUT` `/api/v1/:type/:id/cast/:castId/character` params(type, id, castId) [auth]
  `apps/website/server/api/v1/[type]/[id]/cast/[castId]/character.put.ts`
- `PUT` `/api/v1/:type/:id/characters/:characterId/character` params(type, id, characterId) [auth]
  `apps/website/server/api/v1/[type]/[id]/characters/[characterId]/character.put.ts`

## Source Files

Read these before implementing or modifying this subsystem:
- `apps/website/server/api/game-characters/[id]/character.put.ts`
- `apps/website/server/api/movie-characters/[id]/character.put.ts`
- `apps/website/server/api/show-characters/[id]/character.put.ts`
- `apps/website/server/api/v1/[type]/[id]/cast/[castId]/character.put.ts`
- `apps/website/server/api/v1/[type]/[id]/characters/[characterId]/character.put.ts`

---
_Back to [overview.md](./overview.md)_