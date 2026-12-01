---
"@app/website": minor
"@app/supabase": minor
---

`POST /api/v1/projects/{projectId}/crew/sync` accepts several people on one job (two adapters, several sound engineers). Each (job, person) pair is created when missing and reported `unchanged` when it exists, a different person on a job is added next to the current one instead of returning `409 crew_assignment_conflict`, and only the same pair twice in one batch is rejected. The sync still never removes or replaces an assignment. The project editor keeps one person per job and refuses to save a project that has several for a job.
