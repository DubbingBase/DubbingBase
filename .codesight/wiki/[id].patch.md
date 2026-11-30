# [id].patch

> **Navigation aid.** Route list and file locations extracted via AST. Read the source files listed below before implementing or modifying this subsystem.

The [id].patch subsystem handles **2 routes** and touches: auth.

## Routes

- `PATCH` `/api/characters/:id` params(id) [auth]
  `apps/website/server/api/characters/[id].patch.ts`
- `PATCH` `/api/v1/voice-actors/:id` params(id) [auth]
  `apps/website/server/api/v1/voice-actors/[id].patch.ts`

## Source Files

Read these before implementing or modifying this subsystem:
- `apps/website/server/api/characters/[id].patch.ts`
- `apps/website/server/api/v1/voice-actors/[id].patch.ts`

---
_Back to [overview.md](./overview.md)_