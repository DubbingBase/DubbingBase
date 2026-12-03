---
"@app/supabase": patch
---

Make the production-backed local refresh fast and simple. One script, `production-refresh.sh`, now backs `pull-production`, the only refresh task; `reseed`, `sync-storage`, `fetch-seed` and `supabase-link` are removed. It takes a compressed custom-format `pg_dump` instead of a plain-SQL CLI dump, starts the slow local schema reset at once on production's likely version while production is dumped, loads the data in one transaction and uploads Storage at the same time, and caches Storage files by ETag. A cold `pull-production` takes about 35 seconds instead of about 5 minutes.
