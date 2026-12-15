---
"@app/website": patch
---

Bound the server's SQLite cache: keep only the newest 250,000 provider responses and 500,000 key-value rows (it had grown to 16 GB, past the VPS's RAM) and trim in small batches every 10 minutes. The sweep no longer scans every row of the large tables for expired entries, which froze the server for minutes each hour.
