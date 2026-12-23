CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;
SELECT plan(14);

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, email_confirmed_at
) VALUES
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', 'authenticated', 'authenticated',
   'api-studio-admin@example.test', '', '{"role":"admin"}'::JSONB, '{}'::JSONB, now()),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 'authenticated', 'authenticated',
   'api-studio-user@example.test', '', '{"role":"user","trusted":true}'::JSONB, '{}'::JSONB, now());

INSERT INTO public.companies (id, name) OVERRIDING SYSTEM VALUE VALUES (990001, 'Société Étoilée');

-- Only an administrator creates studios through the API.
SELECT throws_ok(
  $$SELECT public.api_create_studio('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
    '10000000-0000-4000-8000-000000000001', '{"name":"Nope"}'::JSONB)$$,
  '42501', NULL, 'a non-admin cannot create a studio'
);
SELECT is((SELECT count(*) FROM public.companies WHERE name = 'Nope'), 0::BIGINT, 'and nothing was written');

-- Invalid input is refused.
SELECT throws_ok(
  $$SELECT public.api_create_studio('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
    '10000000-0000-4000-8000-000000000002', '{"description":"no name"}'::JSONB)$$,
  '22023', NULL, 'a name is required'
);
SELECT throws_ok(
  $$SELECT public.api_create_studio('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
    '10000000-0000-4000-8000-000000000003', '{"name":"Bad Url","website_url":"javascript:alert(1)"}'::JSONB)$$,
  '22023', NULL, 'a non-http website URL is refused'
);

-- Creation with every field.
SELECT is(
  (public.api_create_studio('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
    '10000000-0000-4000-8000-000000000004',
    '{"name":"  Studio Lab  ","country":"France","city":"Paris",
      "website_url":"https://lab.example.test","logo_url":"https://lab.example.test/logo.png",
      "description":"A studio","social_media_links":{"twitter":"https://x.com/lab"}}'::JSONB)
  ->> 'created')::BOOLEAN, TRUE, 'an administrator creates a studio'
);
SELECT results_eq(
  $$SELECT name, country, city, website_url, logo_url, social_media_links ->> 'twitter'
    FROM public.companies WHERE name = 'Studio Lab'$$,
  $$VALUES ('Studio Lab'::TEXT, 'France'::TEXT, 'Paris'::TEXT, 'https://lab.example.test'::TEXT,
            'https://lab.example.test/logo.png'::TEXT, 'https://x.com/lab'::TEXT)$$,
  'every field is stored, the name trimmed'
);
SELECT is(
  (SELECT count(*) FROM public.audit_logs
   WHERE request_id = '10000000-0000-4000-8000-000000000004' AND entity_type = 'studio' AND action = 'create'),
  1::BIGINT, 'the creation is audited once'
);

-- Replay returns the original studio and writes nothing more.
SELECT is(
  (public.api_create_studio('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
    '10000000-0000-4000-8000-000000000004',
    '{"name":"  Studio Lab  ","country":"France","city":"Paris",
      "website_url":"https://lab.example.test","logo_url":"https://lab.example.test/logo.png",
      "description":"A studio","social_media_links":{"twitter":"https://x.com/lab"}}'::JSONB)
  ->> 'replayed')::BOOLEAN, TRUE, 'the same request id replays instead of refusing a duplicate'
);
SELECT is((SELECT count(*) FROM public.companies WHERE name = 'Studio Lab'), 1::BIGINT, 'and creates nothing more');

-- A taken name, ignoring case, accents, hyphens and spacing, returns the matches.
SELECT is(
  public.api_create_studio('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
    '10000000-0000-4000-8000-000000000005', '{"name":"societe  etoilee"}'::JSONB) -> 'studio_id',
  'null'::JSONB, 'an accent- and case-insensitive homonym is not created'
);
SELECT is(
  (public.api_create_studio('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
    '10000000-0000-4000-8000-000000000006', '{"name":"STUDIO-LAB"}'::JSONB) -> 'duplicates' -> 0 ->> 'name'),
  'Studio Lab', 'the existing studio comes back as a match'
);
SELECT is((SELECT count(*) FROM public.companies), 2::BIGINT, 'no duplicate rows were written');

-- Scopes: existing tokens are backfilled, trusted-editor tokens are not.
SELECT lives_ok(
  $$INSERT INTO public.api_tokens (id, user_id, name, prefix, token_hash, scopes)
    SELECT gen_random_uuid(), 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', 'studio scopes', 'dbk_live_zz', repeat('a',64),
           ARRAY['credits:read', 'studios:create', 'studios:update']::text[]$$,
  'the scope constraint accepts the studio scopes'
);
SELECT throws_ok(
  $$INSERT INTO public.api_tokens (id, user_id, name, prefix, token_hash, scopes)
    SELECT gen_random_uuid(), 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', 'bad scope', 'dbk_live_zy', repeat('b',64),
           ARRAY['studios:delete']::text[]$$,
  '23514', NULL, 'an unknown studio scope is refused'
);

SELECT * FROM finish();
ROLLBACK;
