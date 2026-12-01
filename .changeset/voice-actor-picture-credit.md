---
"@app/website": minor
"@app/supabase": minor
"@app/shared-logic": minor
---

Credit voice actor pictures. Credits live in a new `images` table keyed by the stored file, so a restored picture keeps its credit. An upload now carries the picture's author, licence and optional source; the credit of a picture already on the site can be added or corrected without uploading it again (anyone may add a missing credit, trusted contributors and admins may change one). The voice actor page shows the credit under the photo, and the public API takes it on `POST /api/v1/voice-actors/{id}/picture`, sets it with `PUT /api/v1/voice-actors/{id}/picture/credit` and returns it as `picture_credit` on voice actor reads.
