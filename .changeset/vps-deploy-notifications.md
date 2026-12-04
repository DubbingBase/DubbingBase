---
"@app/website": patch
---

Make the VPS deploy post to the admin Discord webhook right before the service restarts and after it, and fail the job when `/api/health` does not answer `ok` within 60 seconds after the restart.
