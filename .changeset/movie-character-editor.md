---
"@app/website": minor
"@app/supabase": minor
---

Film credits get their role from the editors. The movie project editor sends each credited row's role: the existing role of its TMDB cast entry, or a new one that the save registers in the same transaction (`save_dubbing_project_editor_with_movie_characters`, verified against TMDB), and rows that already have their role keep it (a stale role is a conflict). The voice-actor "link work" flow links the credit to the role of a cast entry that has one, and stops at an unlinked credit of the same name instead of adding a twin.
