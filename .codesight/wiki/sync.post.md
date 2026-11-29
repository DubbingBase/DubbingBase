# Sync.post

> **Navigation aid.** Route list and file locations extracted via AST. Read the source files listed below before implementing or modifying this subsystem.

The Sync.post subsystem handles **2 routes** and touches: auth.

## Routes

- `POST` `/api/v1/:type/:id/credits/sync` params(type, id) [auth]
  `apps/website/server/api/v1/[type]/[id]/credits/sync.post.ts`
- `POST` `/api/v1/projects/:projectId/crew/sync` params(projectId) [auth]
  `apps/website/server/api/v1/projects/[projectId]/crew/sync.post.ts`

## Source Files

Read these before implementing or modifying this subsystem:
- `apps/website/server/api/v1/[type]/[id]/credits/sync.post.ts`
- `apps/website/server/api/v1/projects/[projectId]/crew/sync.post.ts`

---
_Back to [overview.md](./overview.md)_