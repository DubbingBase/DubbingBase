-- Run against local Supabase after applying the crew sync migration.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

INSERT INTO auth.users (id, raw_app_meta_data) VALUES
  ('00000000-0000-0000-0000-000000563681', '{"role":"admin"}'),
  ('00000000-0000-0000-0000-000000563682', '{"role":"editor"}');

INSERT INTO public.voice_actors (id, firstname, lastname) VALUES
  (563681001, 'Crew Sync', 'One'), (563681002, 'Crew Sync', 'Two');
INSERT INTO public.jobs (id, name) VALUES
  (563681001, 'Crew Sync One'), (563681002, 'Crew Sync Two'), (563681003, 'Crew Sync Three');
INSERT INTO public.media (id, kind, content_id) OVERRIDING SYSTEM VALUE VALUES (563681001, 'movie', 563681001);
INSERT INTO public.dubbing_projects (id, media_id, language, updated_at)
VALUES (563681001, 563681001, 'fr-FR', '2020-01-01');
INSERT INTO public.dubbing_project_crew (dubbing_project_id, job_id, person_id)
VALUES (563681001, 563681003, 563681002);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.jobs WHERE name = 'Chargé de production') THEN
    RAISE EXCEPTION 'Production job missing from catalog';
  END IF;
  IF has_function_privilege('anon', 'public.api_sync_dubbing_project_crew(uuid,bigint,jsonb,boolean)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.api_sync_dubbing_project_crew(uuid,bigint,jsonb,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'API RPC exposed to browser roles';
  END IF;
END;
$$;

SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_admin UUID := '00000000-0000-0000-0000-000000563681';
  v_editor UUID := '00000000-0000-0000-0000-000000563682';
  v_batch JSONB := '[{"job_id":563681001,"person_id":563681001}]';
  v_result JSONB;
  v_updated_at TIMESTAMP;
BEGIN
  BEGIN
    PERFORM public.api_sync_dubbing_project_crew(v_editor, 563681001, v_batch, FALSE);
    RAISE EXCEPTION 'Non-admin allowed to sync';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM public.api_sync_dubbing_project_crew(v_admin, 563681002, v_batch, TRUE);
    RAISE EXCEPTION 'Missing project accepted';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;

  BEGIN
    PERFORM public.api_sync_dubbing_project_crew(v_admin, 563681001, v_batch || v_batch, FALSE);
    RAISE EXCEPTION 'Duplicate job accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  BEGIN
    PERFORM public.api_sync_dubbing_project_crew(v_admin, 563681001,
      v_batch || '[{"job_id":563681002,"person_id":563681099}]'::JSONB, FALSE);
    RAISE EXCEPTION 'Unknown person accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  BEGIN
    PERFORM public.api_sync_dubbing_project_crew(v_admin, 563681001,
      '[{"job_id":563681099,"person_id":563681001}]', TRUE);
    RAISE EXCEPTION 'Unknown job accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  v_result := public.api_sync_dubbing_project_crew(v_admin, 563681001, v_batch, TRUE);
  IF v_result IS DISTINCT FROM '{"dry_run":true,"data":[{"action":"create","job_id":563681001,"person_id":563681001}]}'::JSONB
     OR (SELECT count(*) FROM public.dubbing_project_crew WHERE dubbing_project_id = 563681001) <> 1
     OR (SELECT updated_at FROM public.dubbing_projects WHERE id = 563681001) <> '2020-01-01'::TIMESTAMP THEN
    RAISE EXCEPTION 'Preview failed or wrote data: %', v_result;
  END IF;

  -- A different person on a job that already has one is added next to them, not a conflict (preview only).
  v_result := public.api_sync_dubbing_project_crew(v_admin, 563681001,
    v_batch || '[{"job_id":563681003,"person_id":563681001}]'::JSONB, TRUE);
  IF v_result #>> '{data,1,action}' IS DISTINCT FROM 'create'
     OR v_result ? 'conflicts'
     OR (SELECT count(*) FROM public.dubbing_project_crew WHERE dubbing_project_id = 563681001) <> 1 THEN
    RAISE EXCEPTION 'A second person on a job was not previewed as an addition: %', v_result;
  END IF;

  v_batch := v_batch || '[{"job_id":563681002,"person_id":563681001}]'::JSONB;
  v_result := public.api_sync_dubbing_project_crew(v_admin, 563681001, v_batch, FALSE);
  IF v_result IS DISTINCT FROM '{"dry_run":false,"data":[{"action":"create","job_id":563681001,"person_id":563681001},{"action":"create","job_id":563681002,"person_id":563681001}]}'::JSONB
     OR (SELECT count(*) FROM public.dubbing_project_crew WHERE dubbing_project_id = 563681001) <> 3
     OR NOT EXISTS (SELECT 1 FROM public.dubbing_project_crew WHERE dubbing_project_id = 563681001
       AND job_id = 563681003 AND person_id = 563681002) THEN
    RAISE EXCEPTION 'Apply failed or changed omitted crew: %', v_result;
  END IF;

  SELECT updated_at INTO v_updated_at FROM public.dubbing_projects WHERE id = 563681001;
  v_result := public.api_sync_dubbing_project_crew(v_admin, 563681001, v_batch, FALSE);
  IF v_result #>> '{data,0,action}' IS DISTINCT FROM 'unchanged'
     OR v_result #>> '{data,1,action}' IS DISTINCT FROM 'unchanged'
     OR v_updated_at <= '2020-01-01'::TIMESTAMP
     OR (SELECT updated_at FROM public.dubbing_projects WHERE id = 563681001) IS DISTINCT FROM v_updated_at
     OR (SELECT count(*) FROM public.audit_logs WHERE entity_id = '563681001'
         AND metadata ->> 'source' = 'api_sync_dubbing_project_crew') <> 1 THEN
    RAISE EXCEPTION 'Retry or audit failed: %', v_result;
  END IF;

  -- Two people share one job in a single request; the batch is applied together and a retry changes nothing.
  v_result := public.api_sync_dubbing_project_crew(v_admin, 563681001,
    '[{"job_id":563681001,"person_id":563681002},{"job_id":563681003,"person_id":563681001}]'::JSONB, FALSE);
  IF v_result #>> '{data,0,action}' IS DISTINCT FROM 'create'
     OR v_result #>> '{data,1,action}' IS DISTINCT FROM 'create'
     OR (SELECT count(*) FROM public.dubbing_project_crew
         WHERE dubbing_project_id = 563681001 AND job_id = 563681001) <> 2
     OR (SELECT count(*) FROM public.dubbing_project_crew
         WHERE dubbing_project_id = 563681001 AND job_id = 563681003) <> 2 THEN
    RAISE EXCEPTION 'Two people on one job were not both assigned: %', v_result;
  END IF;
  v_result := public.api_sync_dubbing_project_crew(v_admin, 563681001,
    '[{"job_id":563681001,"person_id":563681002},{"job_id":563681003,"person_id":563681001}]'::JSONB, FALSE);
  IF v_result #>> '{data,0,action}' IS DISTINCT FROM 'unchanged'
     OR v_result #>> '{data,1,action}' IS DISTINCT FROM 'unchanged'
     OR (SELECT count(*) FROM public.dubbing_project_crew WHERE dubbing_project_id = 563681001) <> 5 THEN
    RAISE EXCEPTION 'The retry of a shared job added rows: %', v_result;
  END IF;

  BEGIN
    PERFORM public.save_dubbing_project_editor(
      v_admin, '00000000-0000-0000-0000-000000563683', 563681001, '2020-01-01',
      '{"content_id":563681001,"content_type":"movie","language":"fr-FR","studio_id":null,"status":"draft"}',
      '[]', '[]'
    );
    RAISE EXCEPTION 'Stale editor save accepted after crew sync';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    IF SQLERRM <> 'The project changed since it was loaded; reload before saving' THEN
      RAISE;
    END IF;
  END;
END;
$$;

RESET ROLE;
INSERT INTO public.dubbing_project_crew (dubbing_project_id, job_id, person_id)
VALUES (563681001, 563681003, 563681001);

SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_result JSONB;
BEGIN
  -- A job that already has several people syncs like any other: its existing pairs are unchanged.
  v_result := public.api_sync_dubbing_project_crew('00000000-0000-0000-0000-000000563681', 563681001,
    '[{"job_id":563681003,"person_id":563681002}]', TRUE);
  IF v_result ? 'conflicts' OR v_result #>> '{data,0,action}' IS DISTINCT FROM 'unchanged' THEN
    RAISE EXCEPTION 'A job with several people was not synced: %', v_result;
  END IF;
END;
$$;

ROLLBACK;
