---
"@app/website": patch
---

Run website E2E tests across four concurrent CI jobs and install only headless Chromium. Speed up E2E browser startup by prebundling frequently loaded dependencies. Fix the homepage data mock and search and locale assertions, and propagate Playwright failures to CI. Remove repeated browser navigation from the locale and portrait tests and validate server-rendered routes without hydration.
