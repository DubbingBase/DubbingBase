CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;
SELECT plan(12);

-- Fixtures bypass the duplicate guard trigger, which is what legacy duplicates predate.
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, instance_id, aud, role) VALUES
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
INSERT INTO public.media (id, kind, content_id) OVERRIDING SYSTEM VALUE
  VALUES (990001, 'video_game', 990001), (990002, 'video_game', 990002);
INSERT INTO public.dubbing_projects (id, media_id, language) OVERRIDING SYSTEM VALUE
  VALUES (990001, 990001, 'fr-FR'), (990002, 990002, 'fr-FR');
INSERT INTO public.voice_actors (id, firstname, lastname) OVERRIDING SYSTEM VALUE
  VALUES (990001, 'Jane', 'Doe');
INSERT INTO public.work (id, dubbing_project_id, voice_actor_id, character_label_id, performance, note, reviewed_status, created_at)
  OVERRIDING SYSTEM VALUE VALUES
  (990001, 990001, 990001, private.resolve_work_character_label(990001, 'Kratos'), NULL, NULL, 'waiting', now() - interval '3 day'),
  (990002, 990001, 990001, private.resolve_work_character_label(990001, ' KRATOS '), 'dialogues', 'curated', 'accepted', now() - interval '2 day'),
  (990003, 990001, 990001, private.resolve_work_character_label(990001, 'Kratos'), 'chant', NULL, 'rejected', now() - interval '1 day'),
  (990004, 990002, 990001, private.resolve_work_character_label(990002, 'Kratos'), 'dialogues', 'other project', NULL, now());
INSERT INTO public.votes (id, user_id, work_id, vote_type, created_at) OVERRIDING SYSTEM VALUE VALUES
  (990001, '00000000-0000-4000-8000-0000000000a1', 990001, 'up', now() - interval '3 day'),
  (990002, '00000000-0000-4000-8000-0000000000a1', 990002, 'down', now() - interval '1 day'),
  (990003, '00000000-0000-4000-8000-0000000000b2', 990003, 'up', now()),
  (990004, '00000000-0000-4000-8000-0000000000b2', 990004, 'up', now());
INSERT INTO auth.users (id, instance_id, aud, role, raw_app_meta_data) VALUES
  ('00000000-0000-4000-8000-0000000000ad', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '{"role":"admin"}');
SET LOCAL session_replication_role = origin;

SELECT is(
  (SELECT g->>'groupSize' FROM jsonb_array_elements(public.find_duplicate_work_groups(990000, 5)->'items') AS g),
  '3',
  'the scan finds the three spellings of one role as one group, apart from the other project'
);

SELECT throws_ok(
  $$SELECT public.merge_work_duplicates_atomic(990002, ARRAY[990002, 990003]::bigint[], '{}'::jsonb, '00000000-0000-4000-8000-0000000000a1')$$,
  'PT409', 'duplicate group changed',
  'a partial group is refused'
);
SELECT throws_ok(
  $$SELECT public.merge_work_duplicates_atomic(990002, ARRAY[990001, 990002, 990003]::bigint[], '{"highlight":true}'::jsonb, '00000000-0000-4000-8000-0000000000a1')$$,
  '22023', 'unsupported work fields',
  'an unknown field is refused'
);
SELECT throws_ok(
  $$SELECT public.merge_work_duplicates_atomic(990002, ARRAY[990001, 990002, 990003]::bigint[], '{"character_name":"Atreus"}'::jsonb, '00000000-0000-4000-8000-0000000000a1')$$,
  '22023', 'final role name cannot change merge identity',
  'a name that changes the role identity is refused'
);

SELECT is(
  public.merge_work_duplicates_atomic(990002, ARRAY[990001, 990002, 990003]::bigint[], '{"note":"merged"}'::jsonb, '00000000-0000-4000-8000-0000000000a1'),
  '{"canonicalId": 990002, "mergedIds": [990001, 990003], "preservedVotes": 2, "collapsedVotes": 1}'::jsonb,
  'the merge keeps the canonical credit and reports the votes'
);
SELECT results_eq(
  $$SELECT id, performance, note, reviewed_status FROM public.work WHERE id BETWEEN 990001 AND 990004 ORDER BY id$$,
  $$VALUES (990002::bigint, 'dialogues', 'merged', 'accepted'), (990004::bigint, 'dialogues', 'other project', NULL)$$,
  'omitted fields keep the canonical value, and the other project is untouched'
);
SELECT results_eq(
  $$SELECT id, work_id, vote_type FROM public.votes WHERE id BETWEEN 990001 AND 990004 ORDER BY id$$,
  $$VALUES (990002::bigint, 990002::bigint, 'down'), (990003::bigint, 990002::bigint, 'up'), (990004::bigint, 990004::bigint, 'up')$$,
  'votes move to the canonical credit, keeping one per user (the latest)'
);
SELECT throws_ok(
  $$SELECT public.merge_work_duplicates_atomic(990002, ARRAY[990001, 990002, 990003]::bigint[], '{}'::jsonb, '00000000-0000-4000-8000-0000000000a1')$$,
  'PT409', 'duplicate group changed',
  'a retry after success is a stale group, not a second merge'
);

-- Credit deletion (shared by the API and the history revert) removes the votes and audits them.
SELECT lives_ok(
  $$SELECT * FROM public.delete_voice_actor_work_link(
    '00000000-0000-4000-8000-0000000000ad', '99999999-9999-4999-8999-999999999999', 990004,
    (SELECT updated_at FROM public.work WHERE id = 990004)
  )$$,
  'a credit with votes can be deleted'
);
SELECT is((SELECT count(*) FROM public.work WHERE id = 990004), 0::BIGINT, 'the credit is gone');
SELECT is((SELECT count(*) FROM public.votes WHERE id = 990004), 0::BIGINT, 'its votes are gone');
SELECT is(
  (SELECT jsonb_array_length(metadata -> 'removed_votes') FROM public.audit_logs
   WHERE request_id = '99999999-9999-4999-8999-999999999999'),
  1,
  'the audit entry keeps the removed votes'
);

SELECT * FROM finish();
ROLLBACK;
