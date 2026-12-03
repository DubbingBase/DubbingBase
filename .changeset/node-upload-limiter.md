---
"@app/website": patch
---

Rate limit profile picture uploads on a production Node server with an in-memory limiter (10 per 60 seconds per IP and per account, the same as the Cloudflare binding). Before, only Workers enforced the limit and Node skipped it. The Worker behaviour is unchanged.
