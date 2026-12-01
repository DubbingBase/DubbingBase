# Character.post

> **Navigation aid.** Route list and file locations extracted via AST. Read the source files listed below before implementing or modifying this subsystem.

The Character.post subsystem handles **3 routes** and touches: auth.

## Routes

- `POST` `/api/game-characters/:id/character` params(id) [auth]
  `apps/website/server/api/game-characters/[id]/character.post.ts`
- `POST` `/api/movie-characters/:id/character` params(id) [auth]
  `apps/website/server/api/movie-characters/[id]/character.post.ts`
- `POST` `/api/show-characters/:id/character` params(id) [auth]
  `apps/website/server/api/show-characters/[id]/character.post.ts`

## Source Files

Read these before implementing or modifying this subsystem:
- `apps/website/server/api/game-characters/[id]/character.post.ts`
- `apps/website/server/api/movie-characters/[id]/character.post.ts`
- `apps/website/server/api/show-characters/[id]/character.post.ts`

---
_Back to [overview.md](./overview.md)_