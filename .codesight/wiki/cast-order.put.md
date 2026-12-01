# Cast-order.put

> **Navigation aid.** Route list and file locations extracted via AST. Read the source files listed below before implementing or modifying this subsystem.

The Cast-order.put subsystem handles **1 routes** and touches: auth.

## Routes

- `PUT` `/api/v1/:type/:id/cast-order` params(type, id) [auth]
  `apps/website/server/api/v1/[type]/[id]/cast-order.put.ts`

## Related Models

- **game_cast_orders** (3 fields) → [database.md](./database.md)
- **game_cast_order_entries** (3 fields) → [database.md](./database.md)

## Source Files

Read these before implementing or modifying this subsystem:
- `apps/website/server/api/v1/[type]/[id]/cast-order.put.ts`

---
_Back to [overview.md](./overview.md)_