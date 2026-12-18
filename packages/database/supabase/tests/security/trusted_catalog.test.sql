CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
BEGIN;
SELECT plan(7);
INSERT INTO auth.users (id, raw_app_meta_data) VALUES
  ('a0935000-0000-4000-8000-000000000001', '{"role":"admin"}'),
  ('a0935000-0000-4000-8000-000000000002', '{"trusted":true}'),
  ('a0935000-0000-4000-8000-000000000003', '{"trusted":true,"blocked":true}');
INSERT INTO public.voice_actors (id, firstname, lastname) VALUES (993523001,'Test','A'),(993523002,'Test','B');
INSERT INTO public.jobs (id,name) VALUES (1,'Artistic Director'),(2,'Adaptation') ON CONFLICT (id) DO NOTHING;
SET LOCAL ROLE service_role;
CREATE TEMP TABLE catalog_fixture AS
  SELECT project_id, updated_at FROM public.save_dubbing_project_editor(
    'a0935000-0000-4000-8000-000000000001', gen_random_uuid(), NULL, NULL,
    '{"content_id":993523101,"content_type":"tv","language":"fr-FR","studio_id":null,"status":"draft"}',
    '[{"job_id":1,"person_id":993523001}]','[]'
  );
CREATE FUNCTION pg_temp.edit_catalog(actor uuid, crew jsonb, lang text DEFAULT 'fr-FR')
RETURNS uuid LANGUAGE SQL AS $$
  SELECT audit_log_id FROM catalog_fixture f,
  LATERAL public.save_dubbing_project_editor(actor,gen_random_uuid(), f.project_id,f.updated_at,
    jsonb_build_object('content_id',993523101,'content_type','tv','language',lang,'studio_id',NULL,'status','draft'),
    crew, '[{"character_name":"Pilote","voice_actor_id":993523002,"performance":"dialogues","note":null}]')
$$;
SELECT throws_ok($$SELECT pg_temp.edit_catalog('a0935000-0000-4000-8000-000000000003','[]')$$,
  '42501',NULL,'blocked overrides the trusted flag');
SELECT throws_ok($$SELECT * FROM public.save_dubbing_project_editor('a0935000-0000-4000-8000-000000000002',
  gen_random_uuid(),NULL,NULL,'{}','[]','[]')$$,'42501',NULL,'trusted cannot create projects');
SELECT throws_ok($$SELECT pg_temp.edit_catalog('a0935000-0000-4000-8000-000000000002','[]','fr-CA')$$,
  '42501',NULL,'trusted cannot change project language');
SELECT lives_ok($$SELECT pg_temp.edit_catalog('a0935000-0000-4000-8000-000000000002','[{"job_id":1,"person_id":993523002}]')$$,
  'trusted can correct crew and add a cast credit to the existing project');
SELECT ok(EXISTS (
  SELECT 1 FROM public.audit_logs a JOIN catalog_fixture f ON a.entity_id=f.project_id::text
  WHERE a.user_id='a0935000-0000-4000-8000-000000000002' AND a.entity_type='dubbing_project'
    AND a.new_value->'crew' @> '[{"job_id":1,"person_id":993523002}]'
    AND a.new_value->'cast' @> '[{"character_name":"Pilote","voice_actor_id":993523002}]'
), 'successful correction is attributed and includes the new crew and cast');
GRANT SELECT ON catalog_fixture TO postgres;
RESET ROLE;
UPDATE public.dubbing_projects SET status = NULL WHERE id IN (SELECT project_id FROM catalog_fixture);
SET LOCAL ROLE service_role;
SELECT lives_ok($trusted_patch$SELECT result.* FROM catalog_fixture fixture
  JOIN public.dubbing_projects project ON project.id = fixture.project_id,
  LATERAL public.save_dubbing_project_editor(
    'a0935000-0000-4000-8000-000000000002', gen_random_uuid(),project.id,project.updated_at,
    '{"content_id":993523101,"content_type":"tv","language":"fr-FR","studio_id":null,"status":"validated"}',
    '[{"job_id":2,"person_id":993523001}]','[]'
  ) result$trusted_patch$, 'trusted can add a crew assignment to a project with an unset status');
SELECT ok(EXISTS (
  SELECT 1 FROM public.dubbing_projects p JOIN catalog_fixture f ON f.project_id = p.id
  WHERE p.status IS NULL
    AND EXISTS (SELECT 1 FROM public.dubbing_project_crew c
      WHERE c.dubbing_project_id = p.id AND c.job_id = 1 AND c.person_id = 993523002)
    AND EXISTS (SELECT 1 FROM public.dubbing_project_crew c
      WHERE c.dubbing_project_id = p.id AND c.job_id = 2 AND c.person_id = 993523001)
), 'trusted crew patch keeps the stored status and unrelated assignment');
SELECT * FROM finish();
ROLLBACK;
