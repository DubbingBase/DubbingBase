-- Run only against an isolated local database after applying all migrations.
-- Fixtures and claim mutations roll back at the end of this test.
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION public.test_complete_actor_during_task_claim()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.category = 'enrich_voice_actor' AND NEW.entity_id ~ '^[1-9][0-9]*$' THEN
    UPDATE public.voice_actors
    SET profile_picture = 'https://example.test/completed.jpg',
        nationality = 'Test',
        date_of_birth = DATE '2000-01-01',
        bio = 'Completed while the claim was being acquired'
    WHERE id = NEW.entity_id::BIGINT
      AND firstname = 'Atomic claim completed during acquisition';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER test_complete_actor_during_task_claim
BEFORE INSERT ON public.gamification_task_locks
FOR EACH ROW EXECUTE FUNCTION public.test_complete_actor_during_task_claim();

DO $$
DECLARE
  owner_id UUID := gen_random_uuid();
  other_user_id UUID := gen_random_uuid();
  first_claim RECORD;
  second_claim RECORD;
  recovered_claim RECORD;
  repeated_claim RECORD;
  skipped_claim RECORD;
  recovered_skip_claim RECORD;
  empty_claim RECORD;
  studio_fallback_claim RECORD;
  explicit_studio_empty RECORD;
  actor_fallback_claim RECORD;
  any_empty_claim RECORD;
  reassigned_claim RECORD;
  stale_task_claim RECORD;
  sampled_claim RECORD;
  consume_count INTEGER;
  studio_id BIGINT;
  actor_fallback_id BIGINT;
  expired_reassignment_id BIGINT;
  completed_during_claim_id BIGINT;
  rank_media_id BIGINT;
  rank_project_id BIGINT;
  rank_studio_id BIGINT;
  popular_ids BIGINT[];
  single_ids BIGINT[];
  uncredited_ids BIGINT[];
  selected_actor_id BIGINT;
  ranking_samples INTEGER := 400;
  popular_draws INTEGER := 0;
  single_draws INTEGER := 0;
  outside_pool_draws INTEGER := 0;
  distinct_single_draws INTEGER;
  drawn_single_ids BIGINT[] := ARRAY[]::BIGINT[];
  sample_index INTEGER;
  expired_reassignment_claim UUID := gen_random_uuid();
BEGIN
  IF has_function_privilege('anon', 'public.claim_gamification_task(text, uuid, text[])', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.claim_gamification_task(text, uuid, text[])', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.claim_gamification_task(text, uuid, text[])', 'EXECUTE')
    OR has_function_privilege('anon', 'public.claim_gamification_task_retry_safe(text, uuid, text[])', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.claim_gamification_task_retry_safe(text, uuid, text[])', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.claim_gamification_task_retry_safe(text, uuid, text[])', 'EXECUTE')
    OR has_function_privilege('anon', 'public.skip_gamification_task_retry_safe(text, uuid, uuid, text[])', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.skip_gamification_task_retry_safe(text, uuid, uuid, text[])', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.skip_gamification_task_retry_safe(text, uuid, uuid, text[])', 'EXECUTE')
    OR has_function_privilege('anon', 'public.consume_gamification_task_claim(uuid, uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.consume_gamification_task_claim(uuid, uuid)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.consume_gamification_task_claim(uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Task claim RPC grants are not service-role only';
  END IF;

  INSERT INTO auth.users (id) VALUES (owner_id), (other_user_id);

  -- Isolate the ranking checks from pre-existing incomplete profiles. The
  -- transaction rolls these synthetic updates back with the fixtures.
  UPDATE public.voice_actors
  SET profile_picture = COALESCE(profile_picture, 'https://example.test/completed.jpg'),
      nationality = COALESCE(nationality, 'Test'),
      date_of_birth = COALESCE(date_of_birth, DATE '2000-01-01'),
      bio = COALESCE(bio, 'Completed before ranking test')
  WHERE profile_picture IS NULL OR nationality IS NULL
    OR date_of_birth IS NULL OR bio IS NULL;
  UPDATE public.companies
  SET logo_url = COALESCE(logo_url, 'https://example.test/completed.png'),
      country = COALESCE(country, 'Test'),
      city = COALESCE(city, 'Test'),
      website_url = COALESCE(website_url, 'https://example.test')
  WHERE logo_url IS NULL OR country IS NULL OR city IS NULL OR website_url IS NULL;

  -- Fixture: 5 popular actors (100 credits each), 210 actors with one credit and
  -- 5 without any credit. The pool is the 200 free actors with the most credits:
  -- the 5 popular ones plus the first 195 single-credit actors.
  INSERT INTO public.media (kind, content_id)
  VALUES ('movie', (SELECT COALESCE(max(content_id), 0) + 1000 FROM public.media))
  RETURNING id INTO rank_media_id;
  INSERT INTO public.dubbing_projects (language, media_id)
  VALUES ('fr-FR', rank_media_id)
  RETURNING id INTO rank_project_id;

  WITH inserted AS (
    INSERT INTO public.voice_actors (firstname, lastname)
    SELECT 'Ranked popular actor ' || n::TEXT, 'Test' FROM generate_series(1, 5) AS n
    RETURNING id
  ) SELECT array_agg(id ORDER BY id) INTO popular_ids FROM inserted;
  WITH inserted AS (
    INSERT INTO public.voice_actors (firstname, lastname)
    SELECT 'Ranked single-credit actor ' || n::TEXT, 'Test' FROM generate_series(1, 210) AS n
    RETURNING id
  ) SELECT array_agg(id ORDER BY id) INTO single_ids FROM inserted;
  WITH inserted AS (
    INSERT INTO public.voice_actors (firstname, lastname)
    SELECT 'Ranked uncredited actor ' || n::TEXT, 'Test' FROM generate_series(1, 5) AS n
    RETURNING id
  ) SELECT array_agg(id ORDER BY id) INTO uncredited_ids FROM inserted;

  INSERT INTO public.work (voice_actor_id, dubbing_project_id)
  SELECT popular.id, rank_project_id
  FROM unnest(popular_ids) AS popular(id), generate_series(1, 100);
  INSERT INTO public.work (voice_actor_id, dubbing_project_id)
  SELECT single.id, rank_project_id FROM unnest(single_ids) AS single(id);

  -- Weighted draw: popular actors come out most of the time, many different
  -- single-credit actors still come out, and only pool members are ever served.
  FOR sample_index IN 1..ranking_samples LOOP
    SELECT * INTO sampled_claim
    FROM public.claim_gamification_task('enrich_voice_actor', owner_id);
    IF sampled_claim.claim_id IS NULL OR sampled_claim.task IS NULL THEN
      RAISE EXCEPTION 'Ranking sampling returned no task at sample %', sample_index;
    END IF;

    selected_actor_id := (sampled_claim.task->>'id')::BIGINT;
    IF selected_actor_id = ANY (popular_ids) THEN
      popular_draws := popular_draws + 1;
    ELSIF selected_actor_id = ANY (single_ids[1:195]) THEN
      single_draws := single_draws + 1;
      drawn_single_ids := drawn_single_ids || selected_actor_id;
    ELSE
      outside_pool_draws := outside_pool_draws + 1;
    END IF;

    DELETE FROM public.gamification_task_locks WHERE claim_id = sampled_claim.claim_id;
  END LOOP;

  SELECT count(DISTINCT drawn.id) INTO distinct_single_draws
  FROM unnest(drawn_single_ids) AS drawn(id);
  -- Expected popular share is 500 / (500 + 195), about 72 percent.
  IF outside_pool_draws > 0
    OR popular_draws < ranking_samples * 0.5
    OR popular_draws > ranking_samples * 0.95
    OR distinct_single_draws < 20 THEN
    RAISE EXCEPTION
      'Ranked draw is wrong: popular %, single %, outside the top-200 pool %, distinct single %',
      popular_draws, single_draws, outside_pool_draws, distinct_single_draws;
  END IF;

  -- Excluded profiles (the contributor's recent skips) are never returned.
  FOR sample_index IN 1..100 LOOP
    SELECT * INTO sampled_claim
    FROM public.claim_gamification_task(
      'enrich_voice_actor', owner_id,
      (SELECT array_agg('enrich_voice_actor:' || excluded.id::TEXT) FROM unnest(popular_ids) AS excluded(id))
    );
    IF (sampled_claim.task->>'id')::BIGINT = ANY (popular_ids) THEN
      RAISE EXCEPTION 'An excluded profile was served';
    END IF;
    DELETE FROM public.gamification_task_locks WHERE claim_id = sampled_claim.claim_id;
  END LOOP;

  INSERT INTO public.companies (name)
  VALUES ('Ranking mix studio')
  RETURNING id INTO rank_studio_id;

  -- Uncredited actors are only served once no credited actor is left.
  UPDATE public.companies
  SET logo_url = 'x', country = 'x', city = 'x', website_url = 'x'
  WHERE id = rank_studio_id;
  UPDATE public.voice_actors
  SET profile_picture = 'https://example.test/completed.jpg',
      nationality = 'Test',
      date_of_birth = DATE '2000-01-01',
      bio = 'Completed after the ranked draw'
  WHERE id = ANY (popular_ids) OR id = ANY (single_ids);
  SELECT * INTO sampled_claim
  FROM public.claim_gamification_task('enrich_voice_actor', owner_id);
  IF (sampled_claim.task->>'id')::BIGINT IS NULL
    OR NOT ((sampled_claim.task->>'id')::BIGINT = ANY (uncredited_ids)) THEN
    RAISE EXCEPTION 'Uncredited actors were not served last: %', sampled_claim.task;
  END IF;
  DELETE FROM public.gamification_task_locks WHERE claim_id = sampled_claim.claim_id;
  UPDATE public.voice_actors
  SET profile_picture = 'https://example.test/completed.jpg',
      nationality = 'Test',
      date_of_birth = DATE '2000-01-01',
      bio = 'Completed after the ranked draw'
  WHERE id = ANY (uncredited_ids);

  INSERT INTO public.voice_actors (firstname, lastname)
  VALUES ('Atomic claim fixture A', 'Test'), ('Atomic claim fixture B', 'Test'),
    ('Atomic claim fixture C', 'Test');

  SELECT * INTO first_claim
  FROM public.claim_gamification_task('enrich_voice_actor', owner_id);
  SELECT * INTO recovered_claim
  FROM public.claim_gamification_task_retry_safe('enrich_voice_actor', owner_id);
  SELECT * INTO repeated_claim
  FROM public.claim_gamification_task_retry_safe('enrich_voice_actor', owner_id);
  SELECT * INTO second_claim
  FROM public.claim_gamification_task('enrich_voice_actor', other_user_id);
  SELECT * INTO skipped_claim
  FROM public.skip_gamification_task_retry_safe('enrich_voice_actor', other_user_id, second_claim.claim_id);
  SELECT * INTO recovered_skip_claim
  FROM public.skip_gamification_task_retry_safe('enrich_voice_actor', other_user_id, second_claim.claim_id);

  IF first_claim.claim_id IS NULL OR second_claim.claim_id IS NULL
    OR first_claim.task->>'id' = second_claim.task->>'id'
    OR recovered_claim.claim_id IS DISTINCT FROM first_claim.claim_id
    OR recovered_claim.task->>'id' IS DISTINCT FROM first_claim.task->>'id'
    OR repeated_claim.claim_id IS DISTINCT FROM first_claim.claim_id
    OR repeated_claim.task->>'id' IS DISTINCT FROM first_claim.task->>'id'
    OR skipped_claim.claim_id IS NULL
    OR skipped_claim.claim_id = second_claim.claim_id
    OR skipped_claim.task->>'id' IS NOT DISTINCT FROM second_claim.task->>'id'
    OR recovered_skip_claim.claim_id IS DISTINCT FROM skipped_claim.claim_id
    OR recovered_skip_claim.task->>'id' IS DISTINCT FROM skipped_claim.task->>'id'
    OR NOT EXISTS (
      SELECT 1 FROM public.gamification_task_locks AS claim
      WHERE claim.claim_id = second_claim.claim_id
        AND claim.user_id = other_user_id
        AND claim.consumed_at IS NOT NULL
        AND claim.expires_at > clock_timestamp()
    )
    OR (SELECT count(*) FROM public.gamification_task_locks AS claim
        WHERE claim.user_id = other_user_id AND claim.expires_at > clock_timestamp()
          AND claim.consumed_at IS NULL) <> 1
    OR first_claim.category <> 'enrich_voice_actor'
    OR first_claim.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'Two active claimants were not given distinct owned tasks';
  END IF;

  SELECT * INTO empty_claim
  FROM public.claim_gamification_task('enrich_voice_actor', owner_id);
  IF empty_claim.task IS NOT NULL OR empty_claim.claim_id IS NOT NULL
    OR empty_claim.expires_at IS NOT NULL
    OR empty_claim.category <> 'enrich_voice_actor' THEN
    RAISE EXCEPTION 'No-task result did not retain a concrete category and null claim fields';
  END IF;

  INSERT INTO public.companies (name)
  VALUES ('Atomic claim fallback studio')
  RETURNING id INTO studio_id;

  -- With voice-actor tasks already active, the studio is the only one left to claim.
  SELECT * INTO studio_fallback_claim
  FROM public.claim_gamification_task('enrich_studio', owner_id);
  IF studio_fallback_claim.task->>'id' IS DISTINCT FROM studio_id::TEXT
    OR studio_fallback_claim.category <> 'enrich_studio'
    OR studio_fallback_claim.claim_id IS NULL THEN
    RAISE EXCEPTION 'The available studio was not claimed while voice actors were active';
  END IF;

  INSERT INTO public.voice_actors (firstname, lastname)
  VALUES ('Atomic claim fallback actor', 'Test')
  RETURNING id INTO actor_fallback_id;

  -- Explicit studio requests must stay within that category even when an
  -- actor can be claimed.
  SELECT * INTO explicit_studio_empty
  FROM public.claim_gamification_task('enrich_studio', owner_id);
  IF explicit_studio_empty.task IS NOT NULL OR explicit_studio_empty.claim_id IS NOT NULL
    OR explicit_studio_empty.category <> 'enrich_studio' THEN
    RAISE EXCEPTION 'An explicit studio request escaped into another category';
  END IF;

  SELECT * INTO actor_fallback_claim
  FROM public.claim_gamification_task('enrich_voice_actor', other_user_id);
  IF actor_fallback_claim.task->>'id' IS DISTINCT FROM actor_fallback_id::TEXT
    OR actor_fallback_claim.category <> 'enrich_voice_actor'
    OR actor_fallback_claim.claim_id IS NULL THEN
    RAISE EXCEPTION 'The available voice actor was not claimed while the studio was active';
  END IF;

  SELECT * INTO any_empty_claim
  FROM public.claim_gamification_task('enrich_voice_actor', owner_id);
  IF any_empty_claim.task IS NOT NULL OR any_empty_claim.claim_id IS NOT NULL
    OR any_empty_claim.expires_at IS NOT NULL
    OR any_empty_claim.category <> 'enrich_voice_actor' THEN
    RAISE EXCEPTION 'A category with only active claims did not return no-task';
  END IF;

  INSERT INTO public.voice_actors (firstname, lastname)
  VALUES ('Atomic claim expired reassignment', 'Test')
  RETURNING id INTO expired_reassignment_id;
  INSERT INTO public.gamification_task_locks
    (category, entity_id, locked_at, claim_id, user_id, expires_at)
  VALUES
    ('enrich_voice_actor', expired_reassignment_id::TEXT, clock_timestamp(),
      expired_reassignment_claim, owner_id, clock_timestamp() - INTERVAL '1 second');

  SELECT * INTO reassigned_claim
  FROM public.claim_gamification_task('enrich_voice_actor', other_user_id);
  IF reassigned_claim.task->>'id' IS DISTINCT FROM expired_reassignment_id::TEXT
    OR reassigned_claim.claim_id IS NULL
    OR reassigned_claim.claim_id = expired_reassignment_claim
    OR reassigned_claim.expires_at <= clock_timestamp()
    OR NOT EXISTS (
      SELECT 1 FROM public.gamification_task_locks AS claim
      WHERE claim.category = 'enrich_voice_actor'
        AND claim.entity_id = expired_reassignment_id::TEXT
        AND claim.claim_id = reassigned_claim.claim_id
        AND claim.user_id = other_user_id
        AND claim.expires_at > clock_timestamp()
    ) THEN
    RAISE EXCEPTION 'Expired task claim was not reassigned to the new owner';
  END IF;

  INSERT INTO public.voice_actors (firstname, lastname)
  VALUES ('Atomic claim completed during acquisition', 'Test')
  RETURNING id INTO completed_during_claim_id;
  SELECT * INTO stale_task_claim
  FROM public.claim_gamification_task('enrich_voice_actor', owner_id);
  IF stale_task_claim.task IS NOT NULL OR stale_task_claim.claim_id IS NOT NULL
    OR EXISTS (
      SELECT 1 FROM public.gamification_task_locks AS claim
      WHERE claim.category = 'enrich_voice_actor'
        AND claim.entity_id = completed_during_claim_id::TEXT
    )
    OR NOT EXISTS (
      SELECT 1 FROM public.voice_actors AS actor
      WHERE actor.id = completed_during_claim_id
        AND actor.profile_picture IS NOT NULL
        AND actor.nationality IS NOT NULL
        AND actor.date_of_birth IS NOT NULL
        AND actor.bio IS NOT NULL
    ) THEN
    RAISE EXCEPTION 'A task completed during acquisition was returned or left claimed';
  END IF;

  SELECT count(*) INTO consume_count
  FROM public.consume_gamification_task_claim(first_claim.claim_id, other_user_id);
  IF consume_count <> 0 THEN
    RAISE EXCEPTION 'Wrong owner consumed another user claim';
  END IF;

  SELECT count(*) INTO consume_count
  FROM public.consume_gamification_task_claim(gen_random_uuid(), owner_id);
  IF consume_count <> 0 THEN
    RAISE EXCEPTION 'Unknown claim id was consumed';
  END IF;

  UPDATE public.gamification_task_locks
  SET expires_at = clock_timestamp() - INTERVAL '1 second'
  WHERE claim_id = first_claim.claim_id;
  SELECT count(*) INTO consume_count
  FROM public.consume_gamification_task_claim(first_claim.claim_id, owner_id);
  IF consume_count <> 0 THEN
    RAISE EXCEPTION 'Expired claim was consumed';
  END IF;

  UPDATE public.gamification_task_locks
  SET expires_at = clock_timestamp() + INTERVAL '1 minute'
  WHERE claim_id = first_claim.claim_id;
  SELECT count(*) INTO consume_count
  FROM public.consume_gamification_task_claim(first_claim.claim_id, owner_id);
  IF consume_count <> 1 THEN
    RAISE EXCEPTION 'Valid owner could not consume claim';
  END IF;
  SELECT count(*) INTO consume_count
  FROM public.consume_gamification_task_claim(first_claim.claim_id, owner_id);
  IF consume_count <> 0 THEN
    RAISE EXCEPTION 'Replayed claim was consumed';
  END IF;
END;
$$;

ROLLBACK;
