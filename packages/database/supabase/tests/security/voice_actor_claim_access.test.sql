CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;
SELECT plan(24);

-- A: admin, B: the voice actor (linked), C: another contributor, D: a user who never confirmed
-- their email, E: a second voice actor's linked account.
INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, email_confirmed_at
) VALUES
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', 'authenticated', 'authenticated',
   'claim-admin@example.test', '', '{"role":"admin"}'::JSONB, '{}'::JSONB, now()),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 'authenticated', 'authenticated',
   'claim-actor@example.test', '', '{"role":"user"}'::JSONB, '{}'::JSONB, now()),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3', 'authenticated', 'authenticated',
   'claim-other@example.test', '', '{"role":"user"}'::JSONB, '{}'::JSONB, now()),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4', 'authenticated', 'authenticated',
   'claim-unconfirmed@example.test', '', '{"role":"user"}'::JSONB, '{}'::JSONB, NULL),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5', 'authenticated', 'authenticated',
   'claim-actor2@example.test', '', '{"role":"user"}'::JSONB, '{}'::JSONB, now());

INSERT INTO public.voice_actors (id, firstname, lastname, profile_picture) OVERRIDING SYSTEM VALUE
VALUES
  (991001, 'Claim', 'Mine', '991001/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1.jpg'),
  (991002, 'Claim', 'Theirs', '991002/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2.jpg');

-- Linking is an admin act that needs a confirmed email.
SELECT set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', TRUE);
SELECT throws_ok(
  $$SELECT * FROM public.admin_link_user_voice_actor_controlled(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', '11111111-0000-4000-8000-000000000001',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4', 991001)$$,
  'P2002', NULL, 'an account that never confirmed its email cannot be linked'
);
SELECT lives_ok(
  $$SELECT * FROM public.admin_link_user_voice_actor_controlled(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', '11111111-0000-4000-8000-000000000002',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 991001)$$,
  'an admin links a confirmed account to its voice actor'
);
SELECT lives_ok(
  $$SELECT * FROM public.admin_link_user_voice_actor_controlled(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', '11111111-0000-4000-8000-000000000003',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5', 991002)$$,
  'an admin links a second account to a second voice actor'
);
SELECT is(
  (SELECT count(*) FROM public.audit_logs
   WHERE entity_type = 'user_voice_actor_link' AND action = 'create'
     AND user_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1'),
  2::BIGINT, 'each link is audited'
);

SELECT set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', TRUE);
SELECT throws_ok(
  $$SELECT * FROM public.admin_link_user_voice_actor_controlled(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', '11111111-0000-4000-8000-000000000004',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3', 991001)$$,
  '42501', NULL, 'a non-admin cannot link accounts'
);

-- Links are private: nothing for anonymous visitors, own rows for a user, everything for an admin.
SELECT ok(
  NOT has_table_privilege('anon', 'public.user_voice_actor_links', 'SELECT')
  AND NOT has_any_column_privilege('anon', 'public.user_voice_actor_links', 'SELECT'),
  'anonymous visitors cannot read links'
);
SELECT ok(
  NOT has_column_privilege('authenticated', 'public.user_voice_actor_links', 'created_by', 'SELECT')
  AND has_column_privilege('authenticated', 'public.user_voice_actor_links', 'voice_actor_id', 'SELECT'),
  'signed-in users never see which admin created a link'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.user_voice_actor_links', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.user_voice_actor_links', 'DELETE'),
  'links are written only through the controlled functions'
);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2","role":"authenticated","app_metadata":{"role":"user"}}', TRUE);
SELECT results_eq(
  $$SELECT voice_actor_id FROM public.user_voice_actor_links
    WHERE user_id IN ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5')$$,
  $$VALUES (991001)$$,
  'a signed-in user reads only their own link'
);
SELECT set_config('request.jwt.claims',
  '{"sub":"eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1","role":"authenticated","app_metadata":{"role":"admin"}}', TRUE);
SELECT is(
  (SELECT count(*) FROM public.user_voice_actor_links
   WHERE user_id IN ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5')),
  2::BIGINT, 'an admin reads every link'
);
RESET ROLE;

-- The linked voice actor may replace their own picture; other contributors may not.
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_voice_actor_picture(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3', 991001,
    '991001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1.jpg',
    '991001/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1.jpg', 'Other', NULL, 'cc0-1.0')$$,
  '42501', NULL, 'an unlinked contributor cannot replace a picture'
);
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_voice_actor_picture(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 991002,
    '991002/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2.jpg',
    '991002/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2.jpg', 'Mine', NULL, 'cc0-1.0')$$,
  '42501', NULL, 'a linked voice actor cannot replace another voice actor''s picture'
);
SELECT lives_ok(
  $$SELECT * FROM public.controlled_set_voice_actor_picture(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 991001,
    '991001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3.jpg',
    '991001/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1.jpg', 'Me', NULL, 'cc0-1.0')$$,
  'the linked voice actor replaces their own picture'
);
SELECT is(
  (SELECT profile_picture FROM public.voice_actors WHERE id = 991001),
  '991001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3.jpg', 'the new picture is stored'
);

-- Its credit.
SELECT throws_ok(
  $$SELECT public.controlled_set_voice_actor_picture_credit(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3', 991001,
    '991001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3.jpg', 'Other', NULL, 'cc-by-4.0')$$,
  '42501', NULL, 'an unlinked contributor cannot change an existing picture credit'
);
SELECT lives_ok(
  $$SELECT public.controlled_set_voice_actor_picture_credit(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 991001,
    '991001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3.jpg', 'Me Again', NULL, 'cc-by-4.0')$$,
  'the linked voice actor changes their picture credit'
);

-- Profile fields: open to contributors, status only for the linked voice actor (or an admin).
SELECT lives_ok(
  format($$SELECT public.controlled_update_voice_actor(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3', 991001, '{"bio":"Edited by anyone"}'::JSONB,
    %L::TIMESTAMPTZ, '22222222-0000-4000-8000-000000000001')$$,
    (SELECT updated_at FROM public.voice_actors WHERE id = 991001)),
  'any contributor still edits the bio'
);
SELECT throws_ok(
  format($$SELECT public.controlled_update_voice_actor(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3', 991001, '{"status":"active"}'::JSONB,
    %L::TIMESTAMPTZ, '22222222-0000-4000-8000-000000000002')$$,
    (SELECT updated_at FROM public.voice_actors WHERE id = 991001)),
  '42501', NULL, 'an unlinked contributor cannot set the status'
);
SELECT lives_ok(
  format($$SELECT public.controlled_update_voice_actor(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 991001, '{"status":"active"}'::JSONB,
    %L::TIMESTAMPTZ, '22222222-0000-4000-8000-000000000003')$$,
    (SELECT updated_at FROM public.voice_actors WHERE id = 991001)),
  'the linked voice actor sets the status'
);
SELECT throws_ok(
  format($$SELECT public.controlled_update_voice_actor(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 991002, '{"status":"active"}'::JSONB,
    %L::TIMESTAMPTZ, '22222222-0000-4000-8000-000000000004')$$,
    (SELECT updated_at FROM public.voice_actors WHERE id = 991002)),
  '42501', NULL, 'a linked voice actor cannot set the status of another profile'
);
SELECT throws_ok(
  format($$SELECT public.controlled_update_voice_actor(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 991001, '{"profile_picture":"https://example.test/x.jpg"}'::JSONB,
    %L::TIMESTAMPTZ, '22222222-0000-4000-8000-000000000005')$$,
    (SELECT updated_at FROM public.voice_actors WHERE id = 991001)),
  '42501', NULL, 'a raw profile_picture value stays admin-only, even for the linked voice actor'
);

-- Unlinking removes the rights at once, and the unlink is audited.
SELECT set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', TRUE);
SELECT lives_ok(
  format($$SELECT * FROM public.delete_user_voice_actor_link_controlled(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', '11111111-0000-4000-8000-000000000005',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 991001, %L::UUID)$$,
    (SELECT id FROM public.user_voice_actor_links
     WHERE user_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2' AND voice_actor_id = 991001)),
  'an admin unlinks the account'
);
SELECT throws_ok(
  $$SELECT * FROM public.controlled_set_voice_actor_picture(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 991001,
    '991001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4.jpg',
    '991001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3.jpg', 'Me', NULL, 'cc0-1.0')$$,
  '42501', NULL, 'an unlinked account loses the right to replace the picture'
);
SELECT is(
  (SELECT count(*) FROM public.audit_logs
   WHERE entity_type = 'user_voice_actor_link' AND action = 'delete'),
  1::BIGINT, 'the unlink is audited'
);

SELECT * FROM finish();
ROLLBACK;
