---
"@app/website": patch
---

Move the scheduled tasks (the per-minute queue dispatcher and the daily trending enqueue) to the VPS. The Node server runs them in process, so the Worker no longer has cron triggers. The VPS environment file must drop `DISABLE_SCHEDULED_TASKS=true`; `docs/vps-deployment.md` has the cutover order.
