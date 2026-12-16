---
"@app/website": patch
---

Run the Node server with the Nitro `node-cluster` preset so every CPU core serves requests. Scheduled tasks and the SQLite sweep take a lease so one worker runs each tick, and the SQLite connection waits for competing writes.
