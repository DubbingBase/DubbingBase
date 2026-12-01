---
"@app/website": minor
"@app/supabase": minor
---

Give show credits their role from the editors. The show project editor sends each credited row's role: the existing role of its TMDB credit (the actor's credit named like the row's character, or their only one), or a new one that the save registers in the same transaction (`save_dubbing_project_editor_with_show_characters`, verified against TMDB), and rows that already have their role keep it (a stale role is a conflict). The voice-actor "link work" flow links the credit to the role of a cast entry whose only credit has one, and stops at an unlinked credit of the same name instead of adding a twin.
