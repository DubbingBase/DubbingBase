CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;
SELECT plan(15);

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, email_confirmed_at
) VALUES
  ('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'authenticated', 'authenticated',
   'api-studio-edit-admin@example.test', '', '{"role":"admin"}'::JSONB, '{}'::JSONB, now()),
  ('dddddddd-dddd-4ddd-8ddd-ddddddddddd2', 'authenticated', 'authenticated',
   'api-studio-edit-user@example.test', '', '{"role":"user","trusted":true}'::JSONB, '{}'::JSONB, now());

INSERT INTO public.companies (id, name, country, social_media_links) OVERRIDING SYSTEM VALUE VALUES
  (990011, 'Studio Anatole Test', 'France', '{"twitter":"https://x.com/anatole"}'::JSONB),
  (990012, 'Société Étoilée Test', NULL, NULL);

SELECT throws_ok(
  $$SELECT public.api_update_studio('dddddddd-dddd-4ddd-8ddd-ddddddddddd2', 990011,
    '20000000-0000-4000-8000-000000000001', '{"city":"Paris"}'::JSONB)$$,
  '42501', NULL, 'a non-admin cannot update a studio'
);
SELECT throws_ok(
  $$SELECT public.api_update_studio('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 999999999,
    '20000000-0000-4000-8000-000000000002', '{"city":"Paris"}'::JSONB)$$,
  'P0002', NULL, 'an unknown studio is reported'
);
SELECT throws_ok(
  $$SELECT public.api_update_studio('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990011,
    '20000000-0000-4000-8000-000000000003', '{}'::JSONB)$$,
  '22023', NULL, 'an empty update is refused'
);
SELECT throws_ok(
  $$SELECT public.api_update_studio('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990011,
    '20000000-0000-4000-8000-000000000004', '{"website_url":"javascript:alert(1)"}'::JSONB)$$,
  '22023', NULL, 'a non-http URL is refused'
);

SELECT is(
  (public.api_update_studio('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990011,
    '20000000-0000-4000-8000-000000000005',
    '{"city":"Paris","social_media_links":{"instagram":"https://instagram.com/anatole"}}'::JSONB)
  ->> 'changed')::BOOLEAN, TRUE, 'an administrator updates a studio'
);
SELECT results_eq(
  $$SELECT name, country, city, social_media_links ->> 'twitter', social_media_links ->> 'instagram'
    FROM public.companies WHERE id = 990011$$,
  $$VALUES ('Studio Anatole Test'::TEXT, 'France'::TEXT, 'Paris'::TEXT, 'https://x.com/anatole'::TEXT,
            'https://instagram.com/anatole'::TEXT)$$,
  'omitted fields and other social links are kept'
);
SELECT is(
  (public.api_update_studio('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990011,
    '20000000-0000-4000-8000-000000000005',
    '{"city":"Paris","social_media_links":{"instagram":"https://instagram.com/anatole"}}'::JSONB)
  ->> 'replayed')::BOOLEAN, TRUE, 'the same request id replays'
);
SELECT throws_ok(
  $$SELECT public.api_update_studio('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990011,
    '20000000-0000-4000-8000-000000000005', '{"city":"Lyon"}'::JSONB)$$,
  '23505', NULL, 'a request id cannot be reused with other data'
);
SELECT is(
  (public.api_update_studio('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990011,
    '20000000-0000-4000-8000-000000000006', '{"city":"Paris"}'::JSONB)
  ->> 'changed')::BOOLEAN, FALSE, 'the stored values change nothing'
);
SELECT is(
  public.api_update_studio('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990011,
    '20000000-0000-4000-8000-000000000007', '{"name":"societe-etoilee  test","city":"Nice"}'::JSONB)
  -> 'duplicates' -> 0 ->> 'id', '990012', 'a rename onto another studio returns it'
);
SELECT results_eq(
  $$SELECT name, city FROM public.companies WHERE id = 990011$$,
  $$VALUES ('Studio Anatole Test'::TEXT, 'Paris'::TEXT)$$,
  'and writes nothing'
);
SELECT is(
  public.api_update_studio('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990011,
    '20000000-0000-4000-8000-000000000008', '{"name":"STUDIO-ANATOLE TEST"}'::JSONB)
  -> 'record' ->> 'name', 'STUDIO-ANATOLE TEST', 'a studio can restyle its own name'
);
SELECT is(
  public.api_update_studio('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990011,
    '20000000-0000-4000-8000-000000000009', '{"country":null}'::JSONB)
  -> 'record' -> 'country', 'null'::JSONB, 'null clears a field'
);
SELECT is(
  (SELECT count(*) FROM public.audit_logs
   WHERE request_id = '20000000-0000-4000-8000-000000000005' AND entity_type = 'studio' AND action = 'update'),
  1::BIGINT, 'the update is audited once'
);
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.api_update_studio(uuid,bigint,uuid,jsonb)', 'EXECUTE'),
  'only the server may call the function'
);

SELECT * FROM finish();
ROLLBACK;
