-- On an unseeded database, leave IDs 1–7 available for the editor's fixed job catalog.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.jobs) THEN
    ALTER SEQUENCE public.jobs_id_seq RESTART WITH 8;
  END IF;
END;
$$;

INSERT INTO public.jobs (name)
VALUES ('Chargé de production')
ON CONFLICT (name) DO NOTHING;

CREATE FUNCTION public.api_sync_dubbing_project_crew(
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
  v_conflicts JSONB;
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
    GROUP BY job_id HAVING count(*) > 1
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

  WITH requested AS (
    SELECT position, (value ->> 'job_id')::BIGINT AS job_id,
           (value ->> 'person_id')::BIGINT AS person_id
    FROM jsonb_array_elements(p_assignments) WITH ORDINALITY AS item(value, position)
  ), matched AS (
    SELECT requested.*, current_crew.assignments, current_crew.matches
    FROM requested
    CROSS JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object(
        'id', crew.id, 'job_id', crew.job_id, 'person_id', crew.person_id
      ) ORDER BY crew.id) AS assignments,
      count(*) = 1 AND bool_and(crew.person_id = requested.person_id) AS matches
      FROM public.dubbing_project_crew AS crew
      WHERE crew.dubbing_project_id = p_project_id AND crew.job_id = requested.job_id
    ) AS current_crew
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'job_id', job_id, 'current_assignments', assignments
         ) ORDER BY position) FILTER (WHERE assignments IS NOT NULL AND NOT matches), '[]'::JSONB),
         jsonb_agg(jsonb_build_object(
           'job_id', job_id, 'person_id', person_id,
           'action', CASE WHEN assignments IS NULL THEN 'create' ELSE 'unchanged' END
         ) ORDER BY position)
  INTO v_conflicts, v_results
  FROM matched;

  IF v_conflicts <> '[]'::JSONB THEN
    RETURN jsonb_build_object('conflicts', v_conflicts);
  END IF;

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
