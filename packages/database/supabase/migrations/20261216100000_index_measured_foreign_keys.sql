-- Indexes for foreign keys that a sequential scan measurably slows on a production-derived copy
-- (work 121k rows, dubbing_projects 25k, wikipedia_credit_review 25k).
--
-- Without them every lookup of a project's works, a studio's projects or a work's credit reviews scans the
-- whole table, and so does the foreign-key check when a project or a work is deleted or merged.
-- Foreign keys on tables with only a few rows, and the audit columns (created_by / updated_by), are left alone:
-- an index there costs writes and buys nothing.
--
-- Additive only. Rollback: DROP INDEX the three indexes below. CREATE INDEX blocks writes to its table for the
-- duration of the build (milliseconds to a second at these sizes); migrations run in a transaction, so
-- CONCURRENTLY is not available.

CREATE INDEX IF NOT EXISTS work_dubbing_project_id_idx
  ON public.work (dubbing_project_id);

CREATE INDEX IF NOT EXISTS dubbing_projects_studio_id_idx
  ON public.dubbing_projects (studio_id);

CREATE INDEX IF NOT EXISTS wikipedia_credit_review_work_id_idx
  ON public.wikipedia_credit_review (work_id);
