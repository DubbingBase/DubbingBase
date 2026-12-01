---
"@app/website": minor
"@app/supabase": minor
"@app/shared-logic": minor
---

Retire the per-credit `highlight` flag in favour of the game cast order.

- Migration: highlighted characters of each game that were not ranked yet are appended to its cast order, in the order game pages listed them (voiced first, then by name), then `work.highlight` is dropped. The credit functions (`update_voice_actor_work_credit`, `api_mutate_credits`, `save_dubbing_project_editor`, `merge_work_duplicates_atomic`) no longer read or write it.
- v1 API: `highlight` is removed from credits, `PATCH /credits/{workId}` and `POST /credits/sync`; use `cast_rank` or the cast-order endpoints.
- Website: the highlight toggle and star are gone from every project editor and from the duplicate-credit merge; game pages list ranked characters first, then voiced ones, then the rest alphabetically.
