---
"@app/website": minor
---

Add `POST /api/v1/voice-actors/{id}/picture`: upload a voice actor's photo with an API token. Send the image as `multipart/form-data` in the `file` part (JPEG, PNG or WebP, up to 5 MiB, checked by content); it needs the `voice-actors:update` scope and answers with the stored `profile_picture` and its `url`. The same storage and audited swap as the website's upload is used, so replacing an existing picture still needs an administrator or trusted account. The OpenAPI document and the API guide describe the new `multipart/form-data` request.
