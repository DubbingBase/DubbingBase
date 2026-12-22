---
"@app/website": minor
"@app/supabase": minor
---

Public API: `POST /api/v1/studios` creates a dubbing studio (`name`, optional `description`, `country`, `city`, `website_url`, `logo_url` as an http(s) URL, and `social_media_links`). A name that matches an existing studio (ignoring case, accents and hyphens) is refused with `409 duplicate_candidate` and the matches; retrying with the same `Idempotency-Key` returns the original creation. It goes through the same audited `controlled_save_studio` write as the website. New token scopes `studios:create` and `studios:update` (the latter administrator-only, for a later logo upload): a migration grants `studios:create` to existing tokens that hold `credits:create` and `studios:update` to existing tokens that hold `voice-actors:update`.
