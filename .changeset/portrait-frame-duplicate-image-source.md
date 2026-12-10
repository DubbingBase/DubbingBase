---
"@app/website": patch
---

Fix the portrait frame declaring `imageSource` twice after two merges, which broke the website typecheck, build and tests on `main`.
