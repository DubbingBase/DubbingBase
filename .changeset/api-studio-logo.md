---
"@app/website": minor
"@app/supabase": minor
---

Public API: `POST /api/v1/studios/{id}/logo` uploads a studio's logo (`multipart/form-data`, JPEG, PNG or WebP up to 5 MiB, checked by content). The credit is required (`logo_author`, `logo_license`, optional `logo_source_url`) and stored in `public.images` for the new `studio_logos` bucket kind. It needs the administrator-only `studios:update` scope; anyone allowed may add a first logo, replacing one needs an administrator, an editor or a trusted account. The swap, permission checks and audit row commit together in `controlled_set_studio_logo`, and a failed swap removes the staged file.
