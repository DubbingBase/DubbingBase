---
"@app/website": patch
"@app/supabase": patch
---

Limit v1 credit sync and PATCH mutations to 25 credit writes per UTC hour for tokens owned by non-admins. Admin-owned tokens are exempt from the hourly limit.
