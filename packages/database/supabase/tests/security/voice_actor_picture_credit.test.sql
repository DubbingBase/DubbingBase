CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;
SELECT plan(25);

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, email_confirmed_at
) VALUES
  (
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'authenticated', 'authenticated',
    'picture-credit-trusted@example.test', '', '{"role":"user","trusted":true}'::JSONB, '{}'::JSONB, now()
  ),
  (
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd2', 'authenticated', 'authenticated',
    'picture-credit-user@example.test', '', '{"role":"user"}'::JSONB, '{}'::JSONB, now()
  );

INSERT INTO public.voice_actors (id, firstname, lastname, profile_picture) OVERRIDING SYSTEM VALUE
VALUES
  (990001, 'Credit', 'Fresh', NULL),
  (990002, 'Credit', 'Legacy', '990002.jpg');

SELECT is(
  (SELECT count(*) FROM public.images WHERE path = '990002.jpg'), 0::BIGINT,
  'a legacy picture has no credit row'
);

-- First picture with a full credit.
SELECT lives_ok(
  $$SELECT * FROM public.controlled_set_voice_actor_picture(
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd2', 990001,
    '990001/11111111-1111-4111-8111-111111111111.jpg', NULL,
    '  Jane Doe ', 'https://commons.wikimedia.org/wiki/File:Jane.jpg', 'cc-by-sa-4.0')$$,
  'a contributor adds a first picture with its credit'
);
SELECT results_eq(
  $$SELECT author, source_url, license, uploaded_by FROM public.images
    WHERE bucket = 'voice_actor_profile_pictures' AND path = '990001/11111111-1111-4111-8111-111111111111.jpg'$$,
  $$VALUES ('Jane Doe'::TEXT, 'https://commons.wikimedia.org/wiki/File:Jane.jpg'::TEXT, 'cc-by-sa-4.0'::TEXT,
            'dddddddd-dddd-4ddd-8ddd-ddddddddddd2'::UUID)$$,
  'the credit is stored, trimmed, for the new file'
);

-- A replacement through the old four-argument call stores no credit and keeps the old file's.
SELECT lives_ok(
  $$SELECT * FROM public.controlled_set_voice_actor_picture(
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990001,
    '990001/22222222-2222-4222-8222-222222222222.png',
    '990001/11111111-1111-4111-8111-111111111111.jpg')$$,
  'the old four-argument call still works'
);
SELECT is(
  (SELECT count(*) FROM public.images WHERE path = '990001/22222222-2222-4222-8222-222222222222.png'),
  0::BIGINT, 'a picture swapped without a credit has no credit row'
);
SELECT is(
  (SELECT count(*) FROM public.images WHERE path = '990001/11111111-1111-4111-8111-111111111111.jpg'),
  1::BIGINT, 'the replaced file keeps its credit, so restoring it restores the credit'
);

-- Invalid credits are refused and change nothing.
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_voice_actor_picture(
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990001,
    '990001/44444444-4444-4444-8444-444444444444.jpg',
    '990001/22222222-2222-4222-8222-222222222222.png',
    'Jane Doe', NULL, 'all-rights-reserved')$$,
  '23514', NULL, 'an unknown licence is refused'
);
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_voice_actor_picture(
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990001,
    '990001/44444444-4444-4444-8444-444444444444.jpg',
    '990001/22222222-2222-4222-8222-222222222222.png',
    NULL, NULL, 'cc0-1.0')$$,
  '23514', NULL, 'a licence without an author is refused'
);
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_voice_actor_picture(
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990001,
    '990001/44444444-4444-4444-8444-444444444444.jpg',
    '990001/22222222-2222-4222-8222-222222222222.png',
    NULL, 'https://example.test/', NULL)$$,
  '23514', NULL, 'a source without an author is refused'
);
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_voice_actor_picture(
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990001,
    '990001/44444444-4444-4444-8444-444444444444.jpg',
    '990001/22222222-2222-4222-8222-222222222222.png',
    'Jane Doe', 'javascript:alert(1)', 'cc0-1.0')$$,
  '23514', NULL, 'a non-http source is refused'
);
SELECT results_eq(
  $$SELECT (SELECT profile_picture FROM public.voice_actors WHERE id = 990001),
           (SELECT count(*) FROM public.images WHERE path LIKE '990001/4444%')$$,
  $$VALUES ('990001/22222222-2222-4222-8222-222222222222.png'::TEXT, 0::BIGINT)$$,
  'a refused credit leaves the picture and the credits unchanged'
);

-- Access: credits are publicly readable, the uploader is not, and nobody but the service role writes.
SELECT ok(
  has_any_column_privilege('anon', 'public.images', 'SELECT')
  AND has_column_privilege('anon', 'public.images', 'author', 'SELECT'),
  'anyone may read credits'
);
SELECT ok(
  NOT has_column_privilege('anon', 'public.images', 'uploaded_by', 'SELECT')
  AND NOT has_column_privilege('authenticated', 'public.images', 'uploaded_by', 'SELECT'),
  'the uploader is not exposed'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.images', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.images', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.images', 'DELETE'),
  'signed-in users cannot write credits directly'
);
SELECT ok(
  NOT has_function_privilege('authenticated',
    'public.controlled_set_voice_actor_picture(uuid,bigint,text,text,text,text,text)', 'EXECUTE'),
  'signed-in users cannot call the swap directly'
);

-- Crediting an existing picture without uploading it again.
SELECT lives_ok(
  $$SELECT public.controlled_set_voice_actor_picture_credit(
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd2', 990002, '990002.jpg', 'Old Author', NULL, 'cc-by-4.0')$$,
  'a contributor adds a missing credit to a legacy picture'
);
SELECT results_eq(
  $$SELECT author, license FROM public.images WHERE bucket = 'voice_actor_profile_pictures' AND path = '990002.jpg'$$,
  $$VALUES ('Old Author'::TEXT, 'cc-by-4.0'::TEXT)$$,
  'the legacy picture now has a credit'
);
SELECT ok(
  (SELECT previous_value -> 'picture_credit' = 'null'::JSONB
      AND new_value -> 'picture_credit' ->> 'author' = 'Old Author'
   FROM public.audit_logs WHERE entity_type = 'voice_actor' AND entity_id = '990002'
   ORDER BY created_at DESC LIMIT 1),
  'adding a credit is audited'
);
SELECT throws_ok(
  $$SELECT public.controlled_set_voice_actor_picture_credit(
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd2', 990002, '990002.jpg', 'Someone Else', NULL, 'cc0-1.0')$$,
  '42501', NULL, 'an untrusted account cannot change an existing credit'
);
SELECT lives_ok(
  $$SELECT public.controlled_set_voice_actor_picture_credit(
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990002, '990002.jpg', 'Fixed Author',
    'https://example.test/photo', 'cc-by-sa-3.0')$$,
  'a trusted account corrects an existing credit'
);
SELECT results_eq(
  $$SELECT author, source_url, license FROM public.images WHERE path = '990002.jpg'$$,
  $$VALUES ('Fixed Author'::TEXT, 'https://example.test/photo'::TEXT, 'cc-by-sa-3.0'::TEXT)$$,
  'the corrected credit replaces the old one'
);
SELECT throws_ok(
  $$SELECT public.controlled_set_voice_actor_picture_credit(
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990002, '990002-other.jpg', 'X', NULL, 'cc0-1.0')$$,
  '40001', NULL, 'a credit for a picture that changed meanwhile is refused'
);
UPDATE public.voice_actors SET profile_picture = 'https://example.test/remote.jpg' WHERE id = 990002;
SELECT throws_ok(
  $$SELECT public.controlled_set_voice_actor_picture_credit(
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990002, 'https://example.test/remote.jpg', 'X', NULL, 'cc0-1.0')$$,
  '22023', NULL, 'an external picture URL cannot be credited'
);
SELECT throws_ok(
  $$SELECT public.controlled_set_voice_actor_picture_credit(
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 990001,
    '990001/22222222-2222-4222-8222-222222222222.png', 'X', NULL, 'not-a-licence')$$,
  '23514', NULL, 'an unknown licence is refused'
);
SELECT ok(
  NOT has_function_privilege('authenticated',
    'public.controlled_set_voice_actor_picture_credit(uuid,bigint,text,text,text,text)', 'EXECUTE'),
  'signed-in users cannot call the credit function directly'
);

SELECT * FROM finish();
ROLLBACK;
