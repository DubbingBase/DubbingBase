---
"@app/website": patch
---

Stop archiving scans of pages whose section list contains a generated section without an index. The Portuguese Wikipedia returns its auto-generated references section that way, and one such entry made the whole list invalid, so those pages could never be scanned. Such sections are now skipped like template-transcluded ones.
