BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(35);

INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
  ('90000000-0000-4000-8000-000000000001', 'company-admin@example.test', '{"role":"admin"}'),
  ('90000000-0000-4000-8000-000000000002', 'company-user@example.test', '{}');

INSERT INTO public.companies (id, name) OVERRIDING SYSTEM VALUE VALUES (900001, 'Seeded Studio');
INSERT INTO public.companies (id, name, roles) OVERRIDING SYSTEM VALUE
VALUES (900002, 'Seeded Maker', ARRAY['manufacturer']);

SELECT results_eq(
  $$SELECT roles FROM public.companies WHERE id = 900001$$,
  $$VALUES (ARRAY['studio'])$$, 'a company is a studio unless told otherwise'
);
SELECT throws_ok(
  $$UPDATE public.companies SET roles = ARRAY['distributor'] WHERE id = 900001$$,
  '23514', NULL, 'unknown roles are refused'
);
SELECT throws_ok(
  $$UPDATE public.companies SET roles = ARRAY[]::text[] WHERE id = 900001$$,
  '23514', NULL, 'a company keeps at least one role'
);

INSERT INTO public.media (id, kind, content_id) OVERRIDING SYSTEM VALUE VALUES (900001, 'toy', 900001);
SELECT lives_ok(
  $$INSERT INTO public.dubbing_projects (language, media_id, studio_id) VALUES ('fr-FR', 900001, 900002)$$,
  'a project can belong to a company that is not a studio'
);

SET LOCAL ROLE anon;
SELECT results_eq(
  $$SELECT name FROM public.studios WHERE id = 900002$$,
  $$VALUES ('Seeded Maker'::text)$$, 'the old name still reads every company'
);
SELECT throws_ok(
  $$INSERT INTO public.studios (name) VALUES ('Anonymous')$$,
  '42501', NULL, 'the old name grants anonymous visitors no write'
);

RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"role":"authenticated","app_metadata":{}}';
SELECT results_eq(
  $$WITH changed AS (UPDATE public.studios SET city = 'Nowhere' WHERE id = 900001 RETURNING 1)
    SELECT count(*) FROM changed$$,
  $$VALUES (0::bigint)$$, 'row security still applies through the old name'
);
SET LOCAL request.jwt.claims = '{"role":"authenticated","app_metadata":{"role":"editor"}}';
SELECT throws_ok(
  $$UPDATE public.companies SET roles = ARRAY['publisher'] WHERE id = 900001$$,
  '42501', NULL, 'even an editor cannot write roles directly'
);

RESET ROLE;
SELECT throws_ok(
  $$SELECT * FROM public.controlled_save_studio(
    '90000000-0000-4000-8000-000000000002', 900001,
    (SELECT updated_at FROM public.companies WHERE id = 900001),
    '90000000-0000-4000-8000-000000000008', '{"roles":["publisher"]}')$$,
  '42501', NULL, 'an ordinary account cannot change roles'
);
SELECT is(
  public.api_update_studio(
    '90000000-0000-4000-8000-000000000001', 900001, '90000000-0000-4000-8000-000000000009',
    '{"roles":["studio","publisher","studio"]}') -> 'record' -> 'roles',
  '["publisher", "studio"]'::jsonb, 'an administrator changes roles, without duplicates'
);
SELECT results_eq(
  $$SELECT new_value -> 'roles' FROM public.audit_logs
    WHERE entity_type = 'studio' AND entity_id = '900001'$$,
  $$VALUES ('["publisher", "studio"]'::jsonb)$$, 'the change is audited once'
);

SELECT is(
  public.api_create_studio(
    '90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-00000000000a',
    '{"name":"New Publisher","roles":["publisher"]}') ->> 'created',
  'true', 'the API creates a company'
);
SELECT results_eq(
  $$SELECT roles FROM public.companies WHERE name = 'New Publisher'$$,
  $$VALUES (ARRAY['publisher'])$$, 'with the roles sent'
);
SELECT is(
  public.api_create_studio(
    '90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-00000000000b',
    '{"name":"seeded maker","roles":["studio"]}') ->> 'created',
  'false', 'one company per name, whatever its roles'
);
SELECT is(
  public.api_update_studio(
    '90000000-0000-4000-8000-000000000001', 900001, '90000000-0000-4000-8000-000000000009',
    '{"roles":["publisher","studio"]}') ->> 'replayed',
  'true', 'a retried roles-only update is replayed'
);
SELECT throws_ok(
  $$SELECT public.api_update_studio(
    '90000000-0000-4000-8000-000000000001', 900001, '90000000-0000-4000-8000-000000000009',
    '{"roles":["manufacturer"]}')$$,
  '23505', NULL, 'the same key cannot carry other roles'
);
SELECT is(
  private.task_json('enrich_studio', '900002', FALSE),
  NULL::jsonb, 'a company that is not a studio gets no studio completion task'
);
SELECT is(
  private.task_json('assign_project_studio',
    (SELECT id::text FROM public.dubbing_projects WHERE media_id = 900001), FALSE),
  NULL::jsonb, 'a project with a company is not offered for studio assignment'
);

SELECT results_eq(
  $$SELECT company_id, role FROM public.project_companies AS link
    JOIN public.dubbing_projects AS project ON project.id = link.project_id
    WHERE project.media_id = 900001$$,
  $$VALUES (900002::bigint, 'studio'::text)$$, 'writing studio_id links the company as the studio'
);

INSERT INTO public.media (id, kind, content_id) OVERRIDING SYSTEM VALUE VALUES (900002, 'toy', 900002);
INSERT INTO public.dubbing_projects (id, language, media_id) OVERRIDING SYSTEM VALUE
VALUES (900002, 'fr-FR', 900002);

SELECT is(
  public.api_update_dubbing_project(
    '90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-00000000000c', 900002,
    '{"companies":[{"company_id":900002,"role":"manufacturer"}]}') -> 'studio_id',
  'null'::jsonb, 'a maker alone does not become the dubbing studio'
);
SELECT is(
  private.task_json('assign_project_studio', '900002', FALSE),
  NULL::jsonb, 'a project whose maker is known is not offered for studio assignment'
);
SELECT is(
  public.api_update_dubbing_project(
    '90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-00000000000d', 900002,
    '{"companies":[{"company_id":900002,"role":"manufacturer"},{"company_id":900001,"role":"studio"}]}')
    -> 'studio_id',
  '900001'::jsonb, 'the studio of the list becomes studio_id'
);
SELECT is(
  public.api_update_dubbing_project(
    '90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-00000000000d', 900002,
    '{"companies":[{"company_id":900002,"role":"manufacturer"},{"company_id":900001,"role":"studio"}]}')
    -> 'companies',
  '[{"role":"studio","company_id":900001},{"role":"manufacturer","company_id":900002}]'::jsonb,
  'a replay returns the companies too'
);
SELECT results_eq(
  $$SELECT new_value -> 'companies' FROM public.audit_logs
    WHERE entity_type = 'dubbing_project' AND entity_id = '900002' AND 'companies' = ANY (changed_fields)
      AND pg_catalog.jsonb_array_length(new_value -> 'companies') = 2
      AND metadata ->> 'source' = 'set_project_companies'$$,
  $$VALUES ('[{"role":"studio","company_id":900001},{"role":"manufacturer","company_id":900002}]'::jsonb)$$,
  'the list is audited'
);
SELECT throws_ok(
  $$SELECT public.api_update_dubbing_project(
    '90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-00000000000e', 900002,
    '{"studio_id":null,"companies":[]}')$$,
  '22023', NULL, 'studio_id and companies are not sent together'
);
SELECT throws_ok(
  $$SELECT public.api_update_dubbing_project(
    '90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-00000000000f', 900002,
    '{"companies":[{"company_id":900001,"role":"distributor"}]}')$$,
  '22023', NULL, 'unknown project roles are refused'
);
SELECT throws_ok(
  $$SELECT public.api_update_dubbing_project(
    '90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000010', 900002,
    '{"companies":[{"company_id":999999,"role":"studio"}]}')$$,
  '23503', NULL, 'unknown companies are refused'
);
UPDATE public.dubbing_projects SET studio_id = NULL WHERE id = 900002;
SELECT results_eq(
  $$SELECT company_id, role FROM public.project_companies WHERE project_id = 900002$$,
  $$VALUES (900002::bigint, 'manufacturer'::text)$$, 'clearing studio_id keeps the other companies'
);

SET LOCAL ROLE anon;
SELECT results_eq(
  $$SELECT role FROM public.project_companies WHERE project_id = 900002$$,
  $$VALUES ('manufacturer'::text)$$, 'anyone reads the companies of a project'
);
SELECT throws_ok(
  $$DELETE FROM public.project_companies WHERE project_id = 900002$$,
  '42501', NULL, 'anonymous visitors cannot write them'
);
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"role":"authenticated","app_metadata":{"role":"admin"}}';
SELECT throws_ok(
  $$INSERT INTO public.project_companies (project_id, company_id, role) VALUES (900002, 900001, 'studio')$$,
  '42501', NULL, 'writes go through the audited functions, even for an admin'
);
SELECT throws_ok(
  $$SELECT private.set_project_companies('90000000-0000-4000-8000-000000000001', 900002, '[]')$$,
  '42501', NULL, 'the writer function is not callable directly'
);
RESET ROLE;

INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
  ('90000000-0000-4000-8000-000000000003', 'company-trusted@example.test', '{"trusted":true}');

SELECT lives_ok(
  $$SELECT * FROM public.save_dubbing_project_editor(
    '90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000021', 900002,
    (SELECT updated_at FROM public.dubbing_projects WHERE id = 900002),
    '{"content_id":900002,"content_type":"toy","language":"fr-FR","status":"pending","studio_id":null,"companies":[{"company_id":900001,"role":"studio"},{"company_id":900002,"role":"manufacturer"}]}',
    '[]', '[]')$$,
  'the editor save writes several companies'
);
SELECT results_eq(
  $$SELECT link.role, project.studio_id FROM public.project_companies AS link
    JOIN public.dubbing_projects AS project ON project.id = link.project_id
    WHERE project.id = 900002 ORDER BY link.role$$,
  $$VALUES ('manufacturer'::text, 900001::bigint), ('studio', 900001)$$,
  'with each role, and the studio mirrored on the project'
);
SELECT throws_ok(
  $$SELECT * FROM public.save_dubbing_project_editor(
    '90000000-0000-4000-8000-000000000003', '90000000-0000-4000-8000-000000000022', 900002,
    (SELECT updated_at FROM public.dubbing_projects WHERE id = 900002),
    '{"content_id":900002,"content_type":"toy","language":"fr-FR","status":"pending","studio_id":null,"companies":[{"company_id":900002,"role":"manufacturer"}]}',
    '[]', '[]')$$,
  '42501', NULL, 'a trusted editor cannot change the companies'
);

SELECT * FROM finish();
ROLLBACK;
