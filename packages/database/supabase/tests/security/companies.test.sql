BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(18);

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

SELECT * FROM finish();
ROLLBACK;
