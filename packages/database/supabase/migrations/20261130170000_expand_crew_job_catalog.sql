-- Crew job catalog: merge the duplicate project-management job and add the dubbing roles that
-- credit pages list but the catalog lacked. Roles credited under another name are not added:
-- "Ingénieur du son" is Enregistrement, "Mixeur" is Mixage, "Direction de plateau" (Quebec) is
-- Direction Artistique, "Chef de projet" / "Gestion de projet" is Chargé de projet.

-- 1. Merge "Gestion de projet" into "Chargé de projet". Crew rows are repointed first because
--    deleting a job cascades to its crew assignments.
DO $$
DECLARE
  v_keep_id BIGINT;
  v_drop_id BIGINT;
BEGIN
  SELECT id INTO v_keep_id FROM public.jobs WHERE name = 'Chargé de projet';
  SELECT id INTO v_drop_id FROM public.jobs WHERE name = 'Gestion de projet';

  IF v_drop_id IS NULL THEN
    NULL;
  ELSIF v_keep_id IS NULL THEN
    UPDATE public.jobs SET name = 'Chargé de projet' WHERE id = v_drop_id;
  ELSE
    -- Nothing may add a crew row for the dropped job between the repoint and the delete: deleting a job
    -- cascades to its crew assignments, and a row inserted in between would be lost.
    LOCK TABLE public.dubbing_project_crew IN SHARE ROW EXCLUSIVE MODE;

    -- The same person already holds the kept job on that project.
    DELETE FROM public.dubbing_project_crew AS duplicate
    USING public.dubbing_project_crew AS kept
    WHERE duplicate.job_id = v_drop_id
      AND kept.job_id = v_keep_id
      AND kept.dubbing_project_id = duplicate.dubbing_project_id
      AND kept.person_id = duplicate.person_id;

    UPDATE public.dubbing_project_crew SET job_id = v_keep_id WHERE job_id = v_drop_id;

    -- Rows that were repeated under the dropped job collapse to one.
    DELETE FROM public.dubbing_project_crew AS duplicate
    USING public.dubbing_project_crew AS first
    WHERE duplicate.job_id = v_keep_id
      AND first.job_id = v_keep_id
      AND first.dubbing_project_id = duplicate.dubbing_project_id
      AND first.person_id = duplicate.person_id
      AND first.id < duplicate.id;

    DELETE FROM public.jobs WHERE id = v_drop_id;
  END IF;
END;
$$;

-- 2. Add the missing roles. Crew jobs are identified by catalog id (the API, the editors and the
--    site's translated labels all use it), so the new jobs get fixed ids instead of whatever the
--    sequence hands out. Fail loudly if one of those ids is held by a different job.
INSERT INTO public.jobs (id, name)
VALUES (10, 'Traduction'), (11, 'Détection'), (12, 'Calligraphie')
ON CONFLICT DO NOTHING;

DO $$
BEGIN
  IF (
    SELECT COUNT(*) FROM public.jobs
    WHERE (id, name) IN ((10, 'Traduction'), (11, 'Détection'), (12, 'Calligraphie'))
  ) <> 3 THEN
    RAISE EXCEPTION 'Crew job ids 10-12 are not available for the new jobs';
  END IF;
END;
$$;

-- Keep the identity sequence ahead of the explicit ids.
SELECT pg_catalog.setval(
  pg_catalog.pg_get_serial_sequence('public.jobs', 'id'),
  (SELECT MAX(id) FROM public.jobs)
);
