CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;
SELECT plan(11);

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, email_confirmed_at
) VALUES
  ('ffffffff-ffff-4fff-8fff-fffffffffff1', 'authenticated', 'authenticated',
   'studio-logo-admin@example.test', '', '{"role":"admin"}'::JSONB, '{}'::JSONB, now()),
  ('ffffffff-ffff-4fff-8fff-fffffffffff2', 'authenticated', 'authenticated',
   'studio-logo-user@example.test', '', '{"role":"user"}'::JSONB, '{}'::JSONB, now());

INSERT INTO public.companies (id, name) OVERRIDING SYSTEM VALUE
VALUES (991001, 'Logo Fresh'), (991002, 'Logo Existing');
UPDATE public.companies SET logo_url = '991002/11111111-1111-4111-8111-111111111111.png' WHERE id = 991002;

-- A first logo with its credit, by a plain contributor.
SELECT lives_ok(
  $$SELECT * FROM public.controlled_set_studio_logo(
    'ffffffff-ffff-4fff-8fff-fffffffffff2', 991001,
    '991001/22222222-2222-4222-8222-222222222222.png', NULL,
    '  Studio Lab ', 'https://lab.example.test/press', 'permission')$$,
  'a contributor adds a first logo with its credit'
);
SELECT is(
  (SELECT logo_url FROM public.companies WHERE id = 991001),
  '991001/22222222-2222-4222-8222-222222222222.png', 'the studio now points at the stored file'
);
SELECT results_eq(
  $$SELECT author, source_url, license FROM public.images
    WHERE bucket = 'studio_logos' AND path = '991001/22222222-2222-4222-8222-222222222222.png'$$,
  $$VALUES ('Studio Lab'::TEXT, 'https://lab.example.test/press'::TEXT, 'permission'::TEXT)$$,
  'the credit is stored, trimmed, for the new file'
);
SELECT is(
  (SELECT count(*) FROM public.audit_logs
   WHERE entity_type = 'studio' AND entity_id = '991001' AND metadata ->> 'source' = 'controlled_set_studio_logo'),
  1::BIGINT, 'the swap is audited once'
);

-- Replacing needs an admin, editor or trusted account.
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_studio_logo(
    'ffffffff-ffff-4fff-8fff-fffffffffff2', 991002,
    '991002/33333333-3333-4333-8333-333333333333.png',
    '991002/11111111-1111-4111-8111-111111111111.png', 'Studio Lab', NULL, 'permission')$$,
  '42501', NULL, 'a plain contributor cannot replace a logo'
);
SELECT lives_ok(
  $$SELECT * FROM public.controlled_set_studio_logo(
    'ffffffff-ffff-4fff-8fff-fffffffffff1', 991002,
    '991002/33333333-3333-4333-8333-333333333333.png',
    '991002/11111111-1111-4111-8111-111111111111.png', 'Studio Lab', NULL, 'permission')$$,
  'an administrator replaces it'
);

-- A stale expected logo is refused.
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_studio_logo(
    'ffffffff-ffff-4fff-8fff-fffffffffff1', 991002,
    '991002/44444444-4444-4444-8444-444444444444.png',
    '991002/11111111-1111-4111-8111-111111111111.png', 'Studio Lab', NULL, 'permission')$$,
  '40001', NULL, 'a logo that changed since it was read is refused'
);

-- Credit and path are validated.
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_studio_logo(
    'ffffffff-ffff-4fff-8fff-fffffffffff1', 991001,
    '991001/55555555-5555-4555-8555-555555555555.png',
    '991001/22222222-2222-4222-8222-222222222222.png', NULL, NULL, 'permission')$$,
  '23514', NULL, 'a logo needs an author'
);
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_studio_logo(
    'ffffffff-ffff-4fff-8fff-fffffffffff1', 991001,
    '991001/55555555-5555-4555-8555-555555555555.png',
    '991001/22222222-2222-4222-8222-222222222222.png', 'Studio Lab', NULL, 'all-rights-reserved')$$,
  '23514', NULL, 'an unknown licence is refused'
);
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_studio_logo(
    'ffffffff-ffff-4fff-8fff-fffffffffff1', 991001, '../evil.png',
    '991001/22222222-2222-4222-8222-222222222222.png', 'Studio Lab', NULL, 'permission')$$,
  '22023', NULL, 'a path outside the studio folder is refused'
);
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_studio_logo(
    'ffffffff-ffff-4fff-8fff-fffffffffff1', 999999999,
    '999999999/66666666-6666-4666-8666-666666666666.png', NULL, 'Studio Lab', NULL, 'permission')$$,
  'P0002', NULL, 'an unknown studio is refused'
);

SELECT * FROM finish();
ROLLBACK;
