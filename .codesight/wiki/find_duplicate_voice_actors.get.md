# Find_duplicate_voice_actors.get

> **Navigation aid.** Route list and file locations extracted via AST. Read the source files listed below before implementing or modifying this subsystem.

The Find_duplicate_voice_actors.get subsystem handles **1 routes** and touches: auth.

## Routes

- `GET` `/api/find_duplicate_voice_actors` [auth]
  `apps/website/server/api/find_duplicate_voice_actors.get.ts`

## Related Models

- **voice_actors** (2 fields) → [database.md](./database.md)
- **user_voice_actor_links** (3 fields) → [database.md](./database.md)
- **voice_actor_subscriptions** (2 fields) → [database.md](./database.md)
- **voice_actor_write_requests** (6 fields) → [database.md](./database.md)
- **user_voice_actor_link_requests** (11 fields) → [database.md](./database.md)
- **voice_actor_merge_requests** (6 fields) → [database.md](./database.md)

## Source Files

Read these before implementing or modifying this subsystem:
- `apps/website/server/api/find_duplicate_voice_actors.get.ts`

---
_Back to [overview.md](./overview.md)_