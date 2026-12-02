-- Rehearse on local Supabase. All fixtures and writes roll back.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users (id, raw_app_meta_data, email_confirmed_at)
VALUES ('00000000-0000-4000-8000-000000000221', '{}', now());
INSERT INTO public.api_tokens (id, user_id, name, prefix, token_hash, scopes)
SELECT token, '00000000-0000-4000-8000-000000000221', 'Quota test', 'dbk_test',
       repeat(digit, 64), ARRAY['credits:create','credits:update']
FROM (VALUES ('00000000-0000-4000-8000-000000000222'::uuid, '1'),
             ('00000000-0000-4000-8000-000000000223'::uuid, '2'),
             ('00000000-0000-4000-8000-000000000224'::uuid, '3')) fixtures(token, digit);
INSERT INTO public.voice_actors (id, firstname, lastname) VALUES (812345672, 'Quota', 'Test');
INSERT INTO public.media (kind, content_id) VALUES ('movie', 812345672);
INSERT INTO private.api_token_credit_quota (token_id, hour_start, write_count)
VALUES ('00000000-0000-4000-8000-000000000222', date_trunc('hour', now(), 'UTC'), 24),
       ('00000000-0000-4000-8000-000000000223', date_trunc('hour', now(), 'UTC') - interval '1 hour', 25);

SET LOCAL ROLE service_role;
DO $$
DECLARE
  owner_id uuid := '00000000-0000-4000-8000-000000000221';
  token_a uuid := '00000000-0000-4000-8000-000000000222';
  token_b uuid := '00000000-0000-4000-8000-000000000223';
  item jsonb := '{"voice_actor_id":812345672,"content_id":812345672,"content_type":"movie","language":"fr-FR","actor_person_id":123,"character_name":"Quota One","performance":"dialogues"}';
  second_item jsonb := item || '{"character_name":"Quota Two"}'::jsonb;
  fresh_token uuid := '00000000-0000-4000-8000-000000000224';
  oversized_batch jsonb;
  result jsonb;
  patch jsonb;
BEGIN
  SELECT jsonb_agg(item || jsonb_build_object('character_name', 'Quota ' || n))
    INTO oversized_batch FROM generate_series(1, 26) AS n;
  BEGIN
    PERFORM public.api_mutate_credits(owner_id, fresh_token, 'sync', oversized_batch);
    RAISE EXCEPTION 'expected a first batch of 26 writes to exceed the quota';
  EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL;
  END;
  BEGIN
    PERFORM public.api_mutate_credits(owner_id, token_a, 'sync', jsonb_build_array(item, second_item));
    RAISE EXCEPTION 'expected the entire two-credit batch to exceed the quota';
  EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL;
  END;
  IF EXISTS (SELECT FROM public.work WHERE voice_actor_id = 812345672) THEN
    RAISE EXCEPTION 'over-budget request leaked credit writes';
  END IF;
  result := public.api_mutate_credits(owner_id, token_a, 'sync', jsonb_build_array(item));
  patch := jsonb_build_array(jsonb_build_object('work_id', result->0->'work_id',
    'expected_updated_at', result->0->'after'->'updated_at', 'character_name', 'Quota Updated'));
  BEGIN
    PERFORM public.api_mutate_credits(owner_id, token_a, 'update', patch);
    RAISE EXCEPTION 'expected PATCH to share the exhausted sync budget';
  EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL;
  END;
  result := public.api_mutate_credits(owner_id, token_a, 'sync', jsonb_build_array(item));
  IF (result->0->>'created')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'duplicate create should be free at the limit';
  END IF;
  PERFORM public.api_mutate_credits(owner_id, token_b, 'update', patch);
  PERFORM public.api_mutate_credits(owner_id, fresh_token, 'sync', oversized_batch - 25);
END;
$$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT write_count FROM private.api_token_credit_quota WHERE token_id = '00000000-0000-4000-8000-000000000224') IS DISTINCT FROM 25
     OR (SELECT write_count FROM private.api_token_credit_quota WHERE token_id = '00000000-0000-4000-8000-000000000223') IS DISTINCT FROM 1
     OR (SELECT write_count FROM private.api_token_credit_quota WHERE token_id = '00000000-0000-4000-8000-000000000222') IS DISTINCT FROM 25 THEN
    RAISE EXCEPTION 'per-token counts or hour rollover incorrect';
  END IF;
  IF has_function_privilege('authenticated', 'public.api_mutate_credits(uuid,uuid,text,jsonb)', 'execute')
     OR has_function_privilege('anon', 'public.api_mutate_credits(uuid,uuid,text,jsonb)', 'execute') THEN
    RAISE EXCEPTION 'unexpected access to quota mutation';
  END IF;
END;
$$;
-- Promote the existing owner with an exhausted token. The next batch uses the current role.
UPDATE auth.users SET raw_app_meta_data = '{"role":"admin"}'
WHERE id = '00000000-0000-4000-8000-000000000221';
SET LOCAL ROLE service_role;
DO $$
DECLARE
  batch jsonb;
  result jsonb;
BEGIN
  SELECT jsonb_agg(jsonb_build_object('voice_actor_id', 812345672, 'content_id', 812345672,
    'content_type', 'movie', 'language', 'fr-FR', 'character_name', 'Admin quota ' || n,
    'actor_person_id', 123, 'performance', 'dialogues')) INTO batch FROM generate_series(1, 26) AS n;
  result := public.api_mutate_credits('00000000-0000-4000-8000-000000000221',
    '00000000-0000-4000-8000-000000000222', 'sync', batch);
  IF jsonb_array_length(result) <> 26 THEN RAISE EXCEPTION 'admin quota exemption failed'; END IF;
  PERFORM public.api_mutate_credits('00000000-0000-4000-8000-000000000221',
    '00000000-0000-4000-8000-000000000222', 'update', jsonb_build_array(jsonb_build_object(
    'work_id', result->0->'work_id', 'expected_updated_at', result->0->'after'->'updated_at',
    'character_name', 'Admin patch')));
END;
$$;
RESET ROLE;
ROLLBACK;
