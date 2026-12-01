-- Crew sync: a job can have several people.
--
-- `api_sync_dubbing_project_crew` treated a job as having one person and refused a batch that named a job
-- twice or that asked for a person next to another one already assigned (HTTP 400 "job_id must be unique
-- within the batch", 409 crew_assignment_conflict). Credits often share a job (two adapters, several
-- sound engineers), and the table has no uniqueness on (project, job).
--
-- Now every requested (job, person) pair is created when it is missing and reported `unchanged` when it
-- already exists; a pair may not appear twice in a batch. The sync still never removes or replaces an
-- assignment. The project editor keeps one person per job and refuses to save a project that has several
-- for a job (55000), so nothing is silently dropped there.
--
-- Rollback: restore the previous definition (20261129093106). Assignments added in the meantime stay.

CREATE OR REPLACE FUNCTION public.api_sync_dubbing_project_crew(
  p_actor_id UUID,
  p_project_id BIGINT,
  p_assignments JSONB,
  p_dry_run BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_metadata JSONB;
  v_results JSONB;
  v_created JSONB;
BEGIN
  SELECT raw_app_meta_data INTO v_actor_metadata
  FROM auth.users WHERE id = p_actor_id
  FOR SHARE;
  IF v_actor_metadata ->> 'role' IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can sync project crew' USING ERRCODE = '42501';
  END IF;
  PERFORM private.assert_contributor(p_actor_id);

  IF p_dry_run IS NULL OR jsonb_typeof(p_assignments) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid crew batch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_assignments) NOT BETWEEN 1 AND 50 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_assignments) AS item(value)
    WHERE jsonb_typeof(value -> 'job_id') IS DISTINCT FROM 'number'
       OR jsonb_typeof(value -> 'person_id') IS DISTINCT FROM 'number'
       OR value ->> 'job_id' !~ '^[1-9][0-9]{0,17}$'
       OR value ->> 'person_id' !~ '^[1-9][0-9]{0,17}$'
  ) OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_assignments) AS assignment(job_id BIGINT, person_id BIGINT)
    GROUP BY job_id, person_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Invalid or duplicate crew assignment' USING ERRCODE = '22023';
  END IF;

  -- Serialize with other syncs and the controlled project editor, even for empty jobs.
  PERFORM 1 FROM public.dubbing_projects WHERE id = p_project_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dubbing project not found' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_assignments) AS assignment(job_id BIGINT, person_id BIGINT)
    LEFT JOIN public.jobs AS job ON job.id = assignment.job_id
    LEFT JOIN public.voice_actors AS person ON person.id = assignment.person_id
    WHERE job.id IS NULL OR person.id IS NULL
  ) THEN
    RAISE EXCEPTION 'A crew job or person does not exist' USING ERRCODE = '23503';
  END IF;

  PERFORM 1 FROM public.dubbing_project_crew
  WHERE dubbing_project_id = p_project_id
  ORDER BY id FOR UPDATE;

  -- Every requested (job, person) pair is either already assigned or created. A job can have several
  -- people (two adapters, say), so a different person on the same job is added, never a conflict.
  SELECT jsonb_agg(jsonb_build_object(
           'job_id', requested.job_id, 'person_id', requested.person_id,
           'action', CASE WHEN EXISTS (
             SELECT 1 FROM public.dubbing_project_crew AS crew
             WHERE crew.dubbing_project_id = p_project_id
               AND crew.job_id = requested.job_id AND crew.person_id = requested.person_id
           ) THEN 'unchanged' ELSE 'create' END
         ) ORDER BY requested.position)
  INTO v_results
  FROM (
    SELECT position, (value ->> 'job_id')::BIGINT AS job_id, (value ->> 'person_id')::BIGINT AS person_id
    FROM jsonb_array_elements(p_assignments) WITH ORDINALITY AS item(value, position)
  ) AS requested;

  IF NOT p_dry_run THEN
    PERFORM set_config('app.mutation_origin', 'api', TRUE);
    WITH created AS (
      INSERT INTO public.dubbing_project_crew (dubbing_project_id, job_id, person_id)
      SELECT p_project_id, job_id, person_id
      FROM jsonb_to_recordset(v_results) AS result(job_id BIGINT, person_id BIGINT, action TEXT)
      WHERE action = 'create'
      RETURNING *
    )
    SELECT jsonb_agg(to_jsonb(created) ORDER BY id) INTO v_created FROM created;

    IF v_created IS NOT NULL THEN
      UPDATE public.dubbing_projects
      SET updated_at = timezone('utc', clock_timestamp())
      WHERE id = p_project_id;

      INSERT INTO public.audit_logs (
        user_id, entity_type, entity_id, action, previous_value, new_value, changed_fields, metadata
      ) VALUES (
        p_actor_id, 'dubbing_project', p_project_id::TEXT, 'update',
        jsonb_build_object('crew_added', '[]'::JSONB), jsonb_build_object('crew_added', v_created),
        ARRAY['crew'], jsonb_build_object('source', 'api_sync_dubbing_project_crew')
      );
    END IF;
  END IF;

  RETURN jsonb_build_object('dry_run', p_dry_run, 'data', v_results);
END;
$$;

ALTER FUNCTION public.api_sync_dubbing_project_crew(UUID, BIGINT, JSONB, BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.api_sync_dubbing_project_crew(UUID, BIGINT, JSONB, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_sync_dubbing_project_crew(UUID, BIGINT, JSONB, BOOLEAN)
  TO service_role;
