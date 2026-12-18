-- Rank contribution tasks by visibility instead of serving a uniformly random profile.
--
-- Before: every incomplete voice actor was equally likely (hash-keyset paging),
-- so a contributor was just as likely to get an actor with no credit as one with
-- hundreds, and "All contributions" picked studios or actors 50/50 even when only a
-- handful of studios were left.
--
-- Now, per category:
--   * voice actors: candidates are the 200 free, incomplete actors with the most
--     credited works (public.work.voice_actor_id); one is drawn with a probability
--     proportional to its work count. Actors without any credit only enter the pool
--     when fewer than 200 credited actors are free, so they are served last.
--   * studios: a random draw among the free, incomplete studios.
--   * "any": the category is drawn proportionally to how many profiles are still
--     incomplete in each, and the other category is the fallback.
--   * p_excluded_entities ('<category>:<id>' strings, at most 200) are never
--     returned. The website sends the profiles the contributor skipped in the last
--     6 hours (kept in the browser), so a skip hides a profile without any schema.
-- The reservation, expired-lease reassignment, advisory locking, stale-claim cleanup and
-- SECURITY DEFINER model from the previous definition are unchanged.
-- The work counts are aggregated on each claim (about 30 ms on 125k credits); introduce a
-- maintained counter only if claim latency becomes a problem.
--
-- The three functions gain an optional trailing p_excluded_entities argument, so the old
-- signatures are dropped first (an extra overload would make PostgREST RPC calls ambiguous).
-- Rollback: drop the new signatures and re-apply the definitions from
-- 20261014183259_atomic_gamification_task_claims.sql and
-- 20261024213939_contribution_retry_idempotency.sql, then ALTER FUNCTION
-- public.claim_gamification_task(TEXT, UUID) SECURITY DEFINER as in
-- 20261221091000_task_claims_studio_privileges.sql, and recreate the two hash indexes
-- dropped below (definitions in 20261014183259); stop sending "excluded" from the website first.
-- The hash-keyset indexes only served the old uniform draw, so they are dropped with it.
DROP INDEX IF EXISTS public.voice_actors_incomplete_task_hash_idx;
DROP INDEX IF EXISTS public.studios_incomplete_task_hash_idx;
DROP FUNCTION public.skip_gamification_task_retry_safe(TEXT, UUID, UUID);
DROP FUNCTION public.claim_gamification_task_retry_safe(TEXT, UUID);
DROP FUNCTION public.claim_gamification_task(TEXT, UUID);

CREATE FUNCTION public.claim_gamification_task(
  p_category TEXT,
  p_user_id UUID,
  p_excluded_entities TEXT[] DEFAULT ARRAY[]::TEXT[]
)
RETURNS TABLE(task JSONB, category TEXT, claim_id UUID, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  candidate_ids BIGINT[];
  candidate_id BIGINT;
  task_sql TEXT;
  next_claim_id UUID;
  next_expiration TIMESTAMPTZ;
  selected_category TEXT;
  categories TEXT[];
  task_json JSONB;
  excluded TEXT[] := COALESCE(p_excluded_entities, ARRAY[]::TEXT[]);
  actor_remaining BIGINT;
  studio_remaining BIGINT;
  attempt INTEGER;
BEGIN
  IF p_user_id IS NULL OR p_category IS NULL
    OR p_category NOT IN ('any', 'enrich_voice_actor', 'enrich_studio')
    OR COALESCE(cardinality(excluded), 0) > 200 THEN
    RAISE EXCEPTION 'Invalid task claim request';
  END IF;

  IF p_category = 'any' THEN
    SELECT count(*) INTO actor_remaining
    FROM public.voice_actors AS va
    WHERE va.profile_picture IS NULL OR va.nationality IS NULL
      OR va.date_of_birth IS NULL OR va.bio IS NULL;
    SELECT count(*) INTO studio_remaining
    FROM public.studios AS s
    WHERE s.logo_url IS NULL OR s.country IS NULL
      OR s.city IS NULL OR s.website_url IS NULL;

    categories := CASE
      WHEN random() * (actor_remaining + studio_remaining) < studio_remaining
        THEN ARRAY['enrich_studio', 'enrich_voice_actor']
      ELSE ARRAY['enrich_voice_actor', 'enrich_studio']
    END;
  ELSE
    categories := ARRAY[p_category];
  END IF;

  next_expiration := clock_timestamp() + INTERVAL '5 minutes';

  FOREACH selected_category IN ARRAY categories LOOP
    -- A second attempt rebuilds the pool when every drawn candidate was taken by a
    -- concurrent claimer between filtering and reservation.
    FOR attempt IN 1..2 LOOP
      IF selected_category = 'enrich_voice_actor' THEN
        SELECT array_agg(pool.id ORDER BY - ln(random()) / pool.weight)
        INTO candidate_ids
        FROM (
          SELECT va.id, GREATEST(COALESCE(works.work_count, 0), 1)::DOUBLE PRECISION AS weight
          FROM public.voice_actors AS va
          LEFT JOIN (
            SELECT w.voice_actor_id, count(*) AS work_count
            FROM public.work AS w
            WHERE w.voice_actor_id IS NOT NULL
            GROUP BY w.voice_actor_id
          ) AS works ON works.voice_actor_id = va.id
          WHERE (va.profile_picture IS NULL OR va.nationality IS NULL
              OR va.date_of_birth IS NULL OR va.bio IS NULL)
            AND NOT ((selected_category || ':' || va.id::TEXT) = ANY (excluded))
            AND NOT EXISTS (
              SELECT 1
              FROM public.gamification_task_locks AS active_claim
              WHERE active_claim.category = selected_category
                AND active_claim.entity_id = va.id::TEXT
                AND active_claim.expires_at > clock_timestamp()
            )
          ORDER BY COALESCE(works.work_count, 0) DESC, va.id
          LIMIT 200
        ) AS pool;
        task_sql := 'SELECT to_jsonb(va)
          FROM public.voice_actors AS va
          WHERE va.id = $1
            AND (va.profile_picture IS NULL OR va.nationality IS NULL
              OR va.date_of_birth IS NULL OR va.bio IS NULL)
          FOR UPDATE OF va SKIP LOCKED';
      ELSE
        SELECT array_agg(pool.id ORDER BY random())
        INTO candidate_ids
        FROM (
          SELECT s.id
          FROM public.studios AS s
          WHERE (s.logo_url IS NULL OR s.country IS NULL
              OR s.city IS NULL OR s.website_url IS NULL)
            AND NOT ((selected_category || ':' || s.id::TEXT) = ANY (excluded))
            AND NOT EXISTS (
              SELECT 1
              FROM public.gamification_task_locks AS active_claim
              WHERE active_claim.category = selected_category
                AND active_claim.entity_id = s.id::TEXT
                AND active_claim.expires_at > clock_timestamp()
            )
          ORDER BY random()
          LIMIT 200
        ) AS pool;
        task_sql := 'SELECT to_jsonb(s)
          FROM public.studios AS s
          WHERE s.id = $1
            AND (s.logo_url IS NULL OR s.country IS NULL
              OR s.city IS NULL OR s.website_url IS NULL)
          FOR UPDATE OF s SKIP LOCKED';
      END IF;

      EXIT WHEN candidate_ids IS NULL;

      FOREACH candidate_id IN ARRAY candidate_ids LOOP
        next_claim_id := NULL;

        -- Try a deterministic per-entity transaction lock without waiting.
        -- This serializes expired-claim reassignment and closes the race
        -- between candidate filtering and insertion without cyclic waits.
        IF NOT pg_try_advisory_xact_lock(
          hashtextextended(selected_category || ':' || candidate_id::TEXT, 0)
        ) THEN
          CONTINUE;
        END IF;

        -- Only an expired row is updated. Active claims are screened above,
        -- advisory locks prevent concurrent claimers from waiting on the
        -- same expired row; insert conflicts never update active rows.
        UPDATE public.gamification_task_locks AS task_lock
        SET locked_at = clock_timestamp(),
            claim_id = gen_random_uuid(),
            user_id = p_user_id,
            expires_at = next_expiration,
            consumed_at = NULL
        WHERE task_lock.category = selected_category
          AND task_lock.entity_id = candidate_id::TEXT
          AND task_lock.expires_at <= clock_timestamp()
        RETURNING task_lock.claim_id INTO next_claim_id;

        IF next_claim_id IS NULL THEN
          INSERT INTO public.gamification_task_locks AS inserted_claim
            (category, entity_id, locked_at, claim_id, user_id, expires_at, consumed_at)
          VALUES
            (selected_category, candidate_id::TEXT, clock_timestamp(),
              gen_random_uuid(), p_user_id, next_expiration, NULL)
          ON CONFLICT ON CONSTRAINT gamification_task_locks_pkey DO NOTHING
          RETURNING inserted_claim.claim_id INTO next_claim_id;
        END IF;

        IF next_claim_id IS NOT NULL THEN
          task_json := NULL;
          EXECUTE task_sql INTO task_json USING candidate_id;
          IF task_json IS NOT NULL THEN
            RETURN QUERY SELECT task_json, selected_category, next_claim_id, next_expiration;
            RETURN;
          END IF;
          DELETE FROM public.gamification_task_locks AS stale_claim
          WHERE stale_claim.claim_id = next_claim_id
            AND stale_claim.user_id = p_user_id;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  RETURN QUERY SELECT NULL::JSONB, selected_category, NULL::UUID, NULL::TIMESTAMPTZ;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_gamification_task(TEXT, UUID, TEXT[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_gamification_task(TEXT, UUID, TEXT[]) TO service_role;

COMMENT ON FUNCTION public.claim_gamification_task(TEXT, UUID, TEXT[]) IS
  'Reserves one incomplete profile for the contributor: voice actors are drawn from the 200 free profiles with the most credited works, weighted by work count; studios and the "any" category mix are drawn from what is left to do; excluded <category>:<id> entries are never returned.';

CREATE FUNCTION public.claim_gamification_task_retry_safe(
  p_category TEXT,
  p_user_id UUID,
  p_excluded_entities TEXT[] DEFAULT ARRAY[]::TEXT[]
)
RETURNS TABLE(task JSONB, category TEXT, claim_id UUID, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  existing_claim public.gamification_task_locks%ROWTYPE;
  existing_task JSONB;
BEGIN
  IF p_user_id IS NULL OR p_category IS NULL
    OR p_category NOT IN ('any', 'enrich_voice_actor', 'enrich_studio') THEN
    RAISE EXCEPTION 'Invalid task claim request';
  END IF;

  -- Serialize acquisitions from one contributor so a lost response or
  -- concurrent retry returns the first claim instead of reserving another.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('contribution-task-claim:' || p_user_id::TEXT, 0)
  );

  SELECT task_claim.* INTO existing_claim
  FROM public.gamification_task_locks AS task_claim
  WHERE task_claim.user_id = p_user_id
    AND task_claim.expires_at > clock_timestamp()
    AND task_claim.consumed_at IS NULL
    AND (p_category = 'any' OR task_claim.category = p_category)
  ORDER BY task_claim.locked_at DESC, task_claim.claim_id
  LIMIT 1;

  IF FOUND THEN
    IF existing_claim.entity_id ~ '^[1-9][0-9]{0,18}$' THEN
      IF existing_claim.entity_id::NUMERIC <= 9223372036854775807::NUMERIC THEN
        IF existing_claim.category = 'enrich_voice_actor' THEN
          SELECT pg_catalog.to_jsonb(actor) INTO existing_task
          FROM public.voice_actors AS actor
          WHERE actor.id = existing_claim.entity_id::BIGINT
            AND (actor.profile_picture IS NULL OR actor.nationality IS NULL
              OR actor.date_of_birth IS NULL OR actor.bio IS NULL);
        ELSE
          SELECT pg_catalog.to_jsonb(studio) INTO existing_task
          FROM public.studios AS studio
          WHERE studio.id = existing_claim.entity_id::BIGINT
            AND (studio.logo_url IS NULL OR studio.country IS NULL
              OR studio.city IS NULL OR studio.website_url IS NULL);
        END IF;
      END IF;
    END IF;

    IF existing_task IS NOT NULL THEN
      RETURN QUERY SELECT
        existing_task,
        existing_claim.category,
        existing_claim.claim_id,
        existing_claim.expires_at;
      RETURN;
    END IF;
  END IF;

  RETURN QUERY
  SELECT * FROM public.claim_gamification_task(p_category, p_user_id, p_excluded_entities);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_gamification_task_retry_safe(TEXT, UUID, TEXT[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_gamification_task_retry_safe(TEXT, UUID, TEXT[])
  TO service_role;

COMMENT ON FUNCTION public.claim_gamification_task_retry_safe(TEXT, UUID, TEXT[]) IS
  'Returns the owner’s existing active claim for the requested category on retry and serializes same-owner acquisitions; otherwise delegates to the atomic claim selector.';

CREATE FUNCTION public.skip_gamification_task_retry_safe(
  p_category TEXT,
  p_user_id UUID,
  p_skip_claim_id UUID,
  p_excluded_entities TEXT[] DEFAULT ARRAY[]::TEXT[]
)
RETURNS TABLE(task JSONB, category TEXT, claim_id UUID, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  skipped_claim public.gamification_task_locks%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_category IS NULL OR p_skip_claim_id IS NULL
    OR p_category NOT IN ('any', 'enrich_voice_actor', 'enrich_studio') THEN
    RAISE EXCEPTION 'Invalid task skip request';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('contribution-task-claim:' || p_user_id::TEXT, 0)
  );

  SELECT claim.* INTO skipped_claim
  FROM public.gamification_task_locks AS claim
  WHERE claim.claim_id = p_skip_claim_id
    AND claim.user_id = p_user_id
    AND (p_category = 'any' OR claim.category = p_category)
  FOR UPDATE;

  -- Keep the entity reserved until its original lease ends, so the selector
  -- cannot immediately return the task the contributor chose to skip.
  IF FOUND AND skipped_claim.consumed_at IS NULL
    AND skipped_claim.expires_at > clock_timestamp() THEN
    UPDATE public.gamification_task_locks AS claim
    SET consumed_at = clock_timestamp()
    WHERE claim.claim_id = p_skip_claim_id
      AND claim.user_id = p_user_id
      AND claim.consumed_at IS NULL;
  END IF;

  -- The regular retry-safe selector returns the new claim on a lost Skip
  -- response, while the skipped (consumed) claim is no longer user-active.
  RETURN QUERY
  SELECT * FROM public.claim_gamification_task_retry_safe(p_category, p_user_id, p_excluded_entities);
END;
$$;

REVOKE ALL ON FUNCTION public.skip_gamification_task_retry_safe(TEXT, UUID, UUID, TEXT[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.skip_gamification_task_retry_safe(TEXT, UUID, UUID, TEXT[])
  TO service_role;

COMMENT ON FUNCTION public.skip_gamification_task_retry_safe(TEXT, UUID, UUID, TEXT[]) IS
  'Consumes an owner-bound active claim without releasing its entity lease, then returns a different claim; replaying the Skip request recovers the next active claim.';

