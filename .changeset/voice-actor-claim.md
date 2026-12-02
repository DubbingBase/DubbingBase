---
"@app/website": minor
"@app/supabase": minor
---

Let a voice actor claim their profile. The account an admin links to a voice actor can now do every edit on that profile, including replacing the profile picture and changing its credit, and sets the outreach status. Links between accounts and voice actors are no longer publicly readable (only the linked user and admins can read them); the voice actor page shows a verified badge, or a claim block that leads to a new `/claim-profile` page explaining how to prove identity from an official X or Instagram account. Linking now requires a confirmed email, and admins can unlink an account from the admin page.
