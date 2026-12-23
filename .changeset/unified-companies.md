---
"@app/website": minor
"@app/shared-logic": minor
"@app/supabase": minor
---

Studios become companies with roles (studio, manufacturer, publisher); a dubbing project lists several companies, each with its role on that project (`project_companies`), editable in the project editors and through `companies` on `PATCH /api/v1/projects/{id}`. The studios page lists companies with the studio role, VTech is a manufacturer, and the public API gains `/api/v1/companies` while `/api/v1/studios` keeps serving companies with the studio role; others, VTech included, are read through `/api/v1/companies`.
