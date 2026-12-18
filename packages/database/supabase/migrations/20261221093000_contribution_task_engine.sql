-- Contribution task engine: more task categories behind the same claim API.
--
-- Categories served by /contribute/task/play (all use the 5 minute reservation in
-- gamification_task_locks, so one person works on an item at a time):
--   enrich_voice_actor, enrich_studio           existing profile completion
--   assign_project_studio                       dubbing projects without a studio
--   localize_character                          canonical characters without a localized name
--   match_external_id                           voice actors without a TMDB/Wikidata id
--   review_wikipedia_credit   (vote)            choose the right role of a Wikipedia cast match, or none
--   confirm_work_credit       (vote)            confirm or reject a credit (with a role) waiting for review
--   report_duplicate_actor    (vote)            are these two profiles the same person?
--   confirm_external_id       (vote)            a proposed external id whose name did not match
--
-- Selection per category keeps the visibility ranking introduced by
-- 20261221092000_rank_contribution_tasks.sql where a cheap signal exists (credits per voice
-- actor or project, roles per character); the vote categories draw randomly among what is
-- still open. A vote item stays open until its votes decide it (see contribution_votes and
-- the answer functions in 20261221094000_contribution_task_answers.sql).
-- "any" now gives each category the same chance and falls through to the next one when a
-- category has nothing left; the "remaining incomplete count" weighting of the previous
-- migration is replaced because the 124k credits waiting for review would otherwise
-- swamp every other category.
--
-- Rollback: re-apply claim_gamification_task, claim_gamification_task_retry_safe and
-- skip_gamification_task_retry_safe from 20261221092000_rank_contribution_tasks.sql, then
-- DROP FUNCTION private.task_pool, private.task_json, private.is_task_category and the
-- tables below once no vote data must be kept.

CREATE TABLE public.contribution_votes (
  category TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  answer TEXT NOT NULL CHECK (length(answer) BETWEEN 1 AND 100),
  weight SMALLINT NOT NULL CHECK (weight BETWEEN 1 AND 3),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (category, entity_id, user_id)
);

-- One row once a vote item is settled (a winning answer) or escalated to the admins.
CREATE TABLE public.contribution_decisions (
  category TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  applied BOOLEAN NOT NULL DEFAULT FALSE,
  note TEXT,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (category, entity_id)
);

-- An external id whose name did not match automatically and now waits for votes.
CREATE TABLE public.contribution_external_id_proposals (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  voice_actor_id BIGINT NOT NULL REFERENCES public.voice_actors (id) ON DELETE CASCADE,
  field TEXT NOT NULL CHECK (field IN ('tmdb_id', 'wikidata_id')),
  value TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 32),
  found_name TEXT,
  proposed_by UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (voice_actor_id, field, value)
);

CREATE INDEX contribution_votes_user_id_idx ON public.contribution_votes (user_id);

ALTER TABLE public.contribution_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contribution_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contribution_external_id_proposals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contribution_votes, public.contribution_decisions,
  public.contribution_external_id_proposals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.contribution_votes, public.contribution_decisions,
  public.contribution_external_id_proposals TO service_role;

CREATE FUNCTION private.is_task_category(p_category TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_category IN (
    'enrich_voice_actor', 'enrich_studio', 'assign_project_studio', 'localize_character',
    'match_external_id', 'review_wikipedia_credit', 'confirm_work_credit',
    'report_duplicate_actor', 'confirm_external_id'
  );
$$;

-- Up to 200 free entity ids of a category, best candidates first or drawn at random.
CREATE FUNCTION private.task_pool(
  p_category TEXT,
  p_user_id UUID,
  p_excluded TEXT[]
)
RETURNS TEXT[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  pool TEXT[];
  sample_start BIGINT;
BEGIN
  IF p_category = 'enrich_voice_actor' THEN
    SELECT array_agg(p.id::TEXT ORDER BY - ln(random()) / p.weight) INTO pool
    FROM (
      SELECT va.id, GREATEST(COALESCE(works.work_count, 0), 1)::DOUBLE PRECISION AS weight
      FROM public.voice_actors AS va
      LEFT JOIN (
        SELECT w.voice_actor_id, count(*) AS work_count
        FROM public.work AS w WHERE w.voice_actor_id IS NOT NULL GROUP BY w.voice_actor_id
      ) AS works ON works.voice_actor_id = va.id
      WHERE (va.profile_picture IS NULL OR va.nationality IS NULL
          OR va.date_of_birth IS NULL OR va.bio IS NULL)
        AND NOT ((p_category || ':' || va.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = va.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY COALESCE(works.work_count, 0) DESC, va.id
      LIMIT 200
    ) AS p;

  ELSIF p_category = 'enrich_studio' THEN
    SELECT array_agg(p.id::TEXT ORDER BY random()) INTO pool
    FROM (
      SELECT s.id FROM public.studios AS s
      WHERE (s.logo_url IS NULL OR s.country IS NULL OR s.city IS NULL OR s.website_url IS NULL)
        AND NOT ((p_category || ':' || s.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = s.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY random() LIMIT 200
    ) AS p;

  ELSIF p_category = 'assign_project_studio' THEN
    SELECT array_agg(p.id::TEXT ORDER BY - ln(random()) / p.weight) INTO pool
    FROM (
      SELECT dp.id, GREATEST(COALESCE(works.work_count, 0), 1)::DOUBLE PRECISION AS weight
      FROM public.dubbing_projects AS dp
      LEFT JOIN (
        SELECT w.dubbing_project_id, count(*) AS work_count
        FROM public.work AS w GROUP BY w.dubbing_project_id
      ) AS works ON works.dubbing_project_id = dp.id
      WHERE dp.studio_id IS NULL
        AND NOT ((p_category || ':' || dp.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = dp.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY COALESCE(works.work_count, 0) DESC, dp.id
      LIMIT 200
    ) AS p;

  ELSIF p_category = 'localize_character' THEN
    SELECT array_agg(p.id::TEXT ORDER BY - ln(random()) / p.weight) INTO pool
    FROM (
      SELECT c.id, GREATEST(COALESCE(links.link_count, 0), 1)::DOUBLE PRECISION AS weight
      FROM public.characters AS c
      LEFT JOIN (
        SELECT linked.character_id, count(*) AS link_count
        FROM (
          SELECT character_id FROM public.movie_characters
          UNION ALL SELECT character_id FROM public.show_characters
          UNION ALL SELECT character_id FROM public.game_characters
        ) AS linked
        WHERE linked.character_id IS NOT NULL GROUP BY linked.character_id
      ) AS links ON links.character_id = c.id
      WHERE (c.localized_names IS NULL OR c.localized_names = '{}'::JSONB)
        AND NOT ((p_category || ':' || c.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = c.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY COALESCE(links.link_count, 0) DESC, c.id
      LIMIT 200
    ) AS p;

  ELSIF p_category = 'match_external_id' THEN
    SELECT array_agg(p.id::TEXT ORDER BY - ln(random()) / p.weight) INTO pool
    FROM (
      SELECT va.id, GREATEST(COALESCE(works.work_count, 0), 1)::DOUBLE PRECISION AS weight
      FROM public.voice_actors AS va
      LEFT JOIN (
        SELECT w.voice_actor_id, count(*) AS work_count
        FROM public.work AS w WHERE w.voice_actor_id IS NOT NULL GROUP BY w.voice_actor_id
      ) AS works ON works.voice_actor_id = va.id
      WHERE va.tmdb_id IS NULL AND va.wikidata_id IS NULL
        AND NOT ((p_category || ':' || va.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = va.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY COALESCE(works.work_count, 0) DESC, va.id
      LIMIT 200
    ) AS p;

  ELSIF p_category = 'review_wikipedia_credit' THEN
    SELECT array_agg(p.id::TEXT ORDER BY random()) INTO pool
    FROM (
      SELECT r.id FROM public.wikipedia_credit_review AS r
      WHERE r.resolved_at IS NULL
        AND NOT ((p_category || ':' || r.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_decisions AS d
          WHERE d.category = p_category AND d.entity_id = r.id::TEXT)
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_votes AS v
          WHERE v.category = p_category AND v.entity_id = r.id::TEXT AND v.user_id = p_user_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = r.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY random() LIMIT 200
    ) AS p;

  ELSIF p_category = 'confirm_work_credit' THEN
    -- 124k rows wait for review: start from a random primary key instead of sorting them all.
    SELECT floor(random() * COALESCE(max(w.id), 1))::BIGINT INTO sample_start FROM public.work AS w;
    SELECT array_agg(p.id::TEXT ORDER BY random()) INTO pool
    FROM (
      SELECT w.id FROM public.work AS w
      WHERE w.reviewed_status = 'waiting' AND w.voice_actor_id IS NOT NULL
        AND COALESCE(w.movie_character_id, w.show_character_id, w.game_character_id) IS NOT NULL
        AND w.id >= sample_start
        AND NOT ((p_category || ':' || w.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_decisions AS d
          WHERE d.category = p_category AND d.entity_id = w.id::TEXT)
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_votes AS v
          WHERE v.category = p_category AND v.entity_id = w.id::TEXT AND v.user_id = p_user_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = w.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY w.id LIMIT 200
    ) AS p;
    IF pool IS NULL THEN
      SELECT array_agg(p.id::TEXT ORDER BY random()) INTO pool
      FROM (
        SELECT w.id FROM public.work AS w
        WHERE w.reviewed_status = 'waiting' AND w.voice_actor_id IS NOT NULL
        AND COALESCE(w.movie_character_id, w.show_character_id, w.game_character_id) IS NOT NULL
          AND w.id < sample_start
          AND NOT ((p_category || ':' || w.id::TEXT) = ANY (p_excluded))
          AND NOT EXISTS (
            SELECT 1 FROM public.contribution_decisions AS d
            WHERE d.category = p_category AND d.entity_id = w.id::TEXT)
          AND NOT EXISTS (
            SELECT 1 FROM public.contribution_votes AS v
            WHERE v.category = p_category AND v.entity_id = w.id::TEXT AND v.user_id = p_user_id)
          AND NOT EXISTS (
            SELECT 1 FROM public.gamification_task_locks AS l
            WHERE l.category = p_category AND l.entity_id = w.id::TEXT
              AND l.expires_at > clock_timestamp())
        ORDER BY w.id LIMIT 200
      ) AS p;
    END IF;

  ELSIF p_category = 'report_duplicate_actor' THEN
    -- Profiles that only differ by case or accents, as 'smaller_id:larger_id'.
    SELECT array_agg(p.pair_id ORDER BY random()) INTO pool
    FROM (
      SELECT pairs.pair_id
      FROM (
        SELECT g.ids[i]::TEXT || ':' || g.ids[j]::TEXT AS pair_id
        FROM (
          SELECT array_agg(va.id ORDER BY va.id) AS ids
          FROM public.voice_actors AS va
          GROUP BY public.unaccent(lower(btrim(va.firstname) || ' ' || btrim(va.lastname)))
          HAVING count(*) > 1
        ) AS g
        CROSS JOIN LATERAL generate_subscripts(g.ids, 1) AS i
        CROSS JOIN LATERAL generate_subscripts(g.ids, 1) AS j
        WHERE i < j
      ) AS pairs
      WHERE NOT ((p_category || ':' || pairs.pair_id) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_decisions AS d
          WHERE d.category = p_category AND d.entity_id = pairs.pair_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_votes AS v
          WHERE v.category = p_category AND v.entity_id = pairs.pair_id AND v.user_id = p_user_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = pairs.pair_id
            AND l.expires_at > clock_timestamp())
      ORDER BY random() LIMIT 200
    ) AS p;

  ELSIF p_category = 'confirm_external_id' THEN
    SELECT array_agg(p.id::TEXT ORDER BY random()) INTO pool
    FROM (
      SELECT pr.id FROM public.contribution_external_id_proposals AS pr
      WHERE pr.proposed_by <> p_user_id
        AND NOT ((p_category || ':' || pr.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_decisions AS d
          WHERE d.category = p_category AND d.entity_id = pr.id::TEXT)
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_votes AS v
          WHERE v.category = p_category AND v.entity_id = pr.id::TEXT AND v.user_id = p_user_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = pr.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY random() LIMIT 200
    ) AS p;
  END IF;

  RETURN pool;
END;
$$;

-- The task shown to the contributor, or NULL when the entity is no longer eligible.
-- With p_lock the profile rows are locked (SKIP LOCKED) like the previous selector did.
CREATE FUNCTION private.task_json(p_category TEXT, p_entity_id TEXT, p_lock BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  numeric_id BIGINT;
  uuid_id UUID;
  task JSONB;
BEGIN
  IF p_category IN ('enrich_voice_actor', 'enrich_studio', 'assign_project_studio',
      'match_external_id', 'review_wikipedia_credit', 'confirm_work_credit',
      'confirm_external_id') THEN
    IF p_entity_id !~ '^[1-9][0-9]{0,18}$'
      OR p_entity_id::NUMERIC > 9223372036854775807::NUMERIC THEN
      RETURN NULL;
    END IF;
    numeric_id := p_entity_id::BIGINT;
  ELSIF p_category = 'localize_character' THEN
    IF p_entity_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN NULL;
    END IF;
    uuid_id := p_entity_id::UUID;
  END IF;

  IF p_category = 'enrich_voice_actor' THEN
    IF p_lock THEN
      SELECT to_jsonb(va) INTO task FROM public.voice_actors AS va
      WHERE va.id = numeric_id
        AND (va.profile_picture IS NULL OR va.nationality IS NULL
          OR va.date_of_birth IS NULL OR va.bio IS NULL)
      FOR UPDATE OF va SKIP LOCKED;
    ELSE
      SELECT to_jsonb(va) INTO task FROM public.voice_actors AS va
      WHERE va.id = numeric_id
        AND (va.profile_picture IS NULL OR va.nationality IS NULL
          OR va.date_of_birth IS NULL OR va.bio IS NULL);
    END IF;

  ELSIF p_category = 'enrich_studio' THEN
    IF p_lock THEN
      SELECT to_jsonb(s) INTO task FROM public.studios AS s
      WHERE s.id = numeric_id
        AND (s.logo_url IS NULL OR s.country IS NULL OR s.city IS NULL OR s.website_url IS NULL)
      FOR UPDATE OF s SKIP LOCKED;
    ELSE
      SELECT to_jsonb(s) INTO task FROM public.studios AS s
      WHERE s.id = numeric_id
        AND (s.logo_url IS NULL OR s.country IS NULL OR s.city IS NULL OR s.website_url IS NULL);
    END IF;

  ELSIF p_category = 'assign_project_studio' THEN
    SELECT jsonb_build_object(
      'id', dp.id, 'language', dp.language, 'media_kind', m.kind,
      'media_content_id', m.content_id,
      'work_count', (SELECT count(*) FROM public.work AS w WHERE w.dubbing_project_id = dp.id))
    INTO task
    FROM public.dubbing_projects AS dp
    JOIN public.media AS m ON m.id = dp.media_id
    WHERE dp.id = numeric_id AND dp.studio_id IS NULL;

  ELSIF p_category = 'localize_character' THEN
    SELECT jsonb_build_object(
      'id', c.id, 'name', c.name,
      'appearances', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('media_kind', a.kind, 'media_content_id', a.content_id))
        FROM (
          SELECT m.kind, m.content_id
          FROM (
            SELECT media_id FROM public.movie_characters WHERE character_id = c.id
            UNION ALL SELECT media_id FROM public.show_characters WHERE character_id = c.id
            UNION ALL SELECT media_id FROM public.game_characters WHERE character_id = c.id
          ) AS linked
          JOIN public.media AS m ON m.id = linked.media_id
          LIMIT 3
        ) AS a), '[]'::JSONB))
    INTO task
    FROM public.characters AS c
    WHERE c.id = uuid_id AND (c.localized_names IS NULL OR c.localized_names = '{}'::JSONB);

  ELSIF p_category = 'match_external_id' THEN
    SELECT jsonb_build_object('id', va.id, 'firstname', va.firstname, 'lastname', va.lastname,
      'work_count', (SELECT count(*) FROM public.work AS w WHERE w.voice_actor_id = va.id))
    INTO task
    FROM public.voice_actors AS va
    WHERE va.id = numeric_id AND va.tmdb_id IS NULL AND va.wikidata_id IS NULL;

  ELSIF p_category = 'review_wikipedia_credit' THEN
    SELECT jsonb_build_object(
      'id', r.id, 'content_type', r.content_type, 'content_id', r.content_id,
      'language', r.language, 'evidence', r.evidence,
      'roles', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', roles.id, 'name', roles.name) ORDER BY roles.name)
        FROM (
          SELECT mc.id, mc.name FROM public.movie_characters AS mc
          WHERE r.content_type = 'movie' AND mc.media_id = m.id
          UNION ALL
          SELECT sc.id, sc.name FROM public.show_characters AS sc
          WHERE r.content_type = 'tv' AND sc.media_id = m.id
          UNION ALL
          SELECT gc.id, gc.name FROM public.game_characters AS gc
          WHERE r.content_type = 'video_game' AND gc.media_id = m.id
          LIMIT 100
        ) AS roles), '[]'::JSONB))
    INTO task
    FROM public.wikipedia_credit_review AS r
    LEFT JOIN public.media AS m ON m.kind = r.content_type AND m.content_id = r.content_id
    WHERE r.id = numeric_id AND r.resolved_at IS NULL;

  ELSIF p_category = 'confirm_work_credit' THEN
    SELECT jsonb_build_object(
      'id', w.id, 'language', dp.language, 'media_kind', m.kind, 'media_content_id', m.content_id,
      'actor', jsonb_build_object('id', va.id, 'firstname', va.firstname, 'lastname', va.lastname),
      'role', COALESCE(mc.name, sc.name, gc.name))
    INTO task
    FROM public.work AS w
    JOIN public.voice_actors AS va ON va.id = w.voice_actor_id
    JOIN public.dubbing_projects AS dp ON dp.id = w.dubbing_project_id
    JOIN public.media AS m ON m.id = dp.media_id
    LEFT JOIN public.movie_characters AS mc ON mc.id = w.movie_character_id
    LEFT JOIN public.show_characters AS sc ON sc.id = w.show_character_id
    LEFT JOIN public.game_characters AS gc ON gc.id = w.game_character_id
    WHERE w.id = numeric_id AND w.reviewed_status = 'waiting'
      AND COALESCE(w.movie_character_id, w.show_character_id, w.game_character_id) IS NOT NULL;

  ELSIF p_category = 'report_duplicate_actor' THEN
    IF p_entity_id !~ '^[1-9][0-9]{0,17}:[1-9][0-9]{0,17}$' THEN
      RETURN NULL;
    END IF;
    SELECT jsonb_build_object('id', p_entity_id, 'actors', jsonb_agg(
      jsonb_build_object('id', va.id, 'firstname', va.firstname, 'lastname', va.lastname,
        'tmdb_id', va.tmdb_id, 'wikidata_id', va.wikidata_id, 'nationality', va.nationality,
        'date_of_birth', va.date_of_birth,
        'work_count', (SELECT count(*) FROM public.work AS w WHERE w.voice_actor_id = va.id))
      ORDER BY va.id))
    INTO task
    FROM public.voice_actors AS va
    WHERE va.id IN (split_part(p_entity_id, ':', 1)::BIGINT, split_part(p_entity_id, ':', 2)::BIGINT)
    HAVING count(*) = 2;

  ELSIF p_category = 'confirm_external_id' THEN
    SELECT jsonb_build_object(
      'id', pr.id, 'field', pr.field, 'value', pr.value, 'found_name', pr.found_name,
      'actor', jsonb_build_object('id', va.id, 'firstname', va.firstname, 'lastname', va.lastname))
    INTO task
    FROM public.contribution_external_id_proposals AS pr
    JOIN public.voice_actors AS va ON va.id = pr.voice_actor_id
    WHERE pr.id = numeric_id
      AND NOT EXISTS (
        SELECT 1 FROM public.contribution_decisions AS d
        WHERE d.category = p_category AND d.entity_id = pr.id::TEXT);
  END IF;

  RETURN task;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_gamification_task(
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
  candidate_ids TEXT[];
  candidate_id TEXT;
  next_claim_id UUID;
  next_expiration TIMESTAMPTZ;
  selected_category TEXT;
  categories TEXT[];
  task_json JSONB;
  excluded TEXT[] := COALESCE(p_excluded_entities, ARRAY[]::TEXT[]);
  attempt INTEGER;
BEGIN
  IF p_user_id IS NULL OR p_category IS NULL
    OR (p_category <> 'any' AND NOT private.is_task_category(p_category))
    OR COALESCE(cardinality(excluded), 0) > 200 THEN
    RAISE EXCEPTION 'Invalid task claim request';
  END IF;

  IF p_category = 'any' THEN
    -- Every category has the same chance; one without anything left is skipped.
    SELECT array_agg(category_name ORDER BY random()) INTO categories
    FROM unnest(ARRAY[
      'enrich_voice_actor', 'enrich_studio', 'assign_project_studio', 'localize_character',
      'match_external_id', 'review_wikipedia_credit', 'confirm_work_credit',
      'report_duplicate_actor', 'confirm_external_id'
    ]) AS category_name;
  ELSE
    categories := ARRAY[p_category];
  END IF;

  next_expiration := clock_timestamp() + INTERVAL '5 minutes';

  FOREACH selected_category IN ARRAY categories LOOP
    -- A second attempt rebuilds the pool when every drawn candidate was taken by a
    -- concurrent claimer between filtering and reservation.
    FOR attempt IN 1..2 LOOP
      candidate_ids := private.task_pool(selected_category, p_user_id, excluded);
      EXIT WHEN candidate_ids IS NULL;

      FOREACH candidate_id IN ARRAY candidate_ids LOOP
        next_claim_id := NULL;

        -- Try a deterministic per-entity transaction lock without waiting.
        -- This serializes expired-claim reassignment and closes the race
        -- between candidate filtering and insertion without cyclic waits.
        IF NOT pg_try_advisory_xact_lock(
          hashtextextended(selected_category || ':' || candidate_id, 0)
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
          AND task_lock.entity_id = candidate_id
          AND task_lock.expires_at <= clock_timestamp()
        RETURNING task_lock.claim_id INTO next_claim_id;

        IF next_claim_id IS NULL THEN
          INSERT INTO public.gamification_task_locks AS inserted_claim
            (category, entity_id, locked_at, claim_id, user_id, expires_at, consumed_at)
          VALUES
            (selected_category, candidate_id, clock_timestamp(),
              gen_random_uuid(), p_user_id, next_expiration, NULL)
          ON CONFLICT ON CONSTRAINT gamification_task_locks_pkey DO NOTHING
          RETURNING inserted_claim.claim_id INTO next_claim_id;
        END IF;

        IF next_claim_id IS NOT NULL THEN
          task_json := private.task_json(selected_category, candidate_id, TRUE);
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

CREATE OR REPLACE FUNCTION public.claim_gamification_task_retry_safe(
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
  existing_claim public.gamification_task_locks%ROWTYPE;
  existing_task JSONB;
BEGIN
  IF p_user_id IS NULL OR p_category IS NULL
    OR (p_category <> 'any' AND NOT private.is_task_category(p_category)) THEN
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
    existing_task := private.task_json(existing_claim.category, existing_claim.entity_id, FALSE);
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

CREATE OR REPLACE FUNCTION public.skip_gamification_task_retry_safe(
  p_category TEXT,
  p_user_id UUID,
  p_skip_claim_id UUID,
  p_excluded_entities TEXT[] DEFAULT ARRAY[]::TEXT[]
)
RETURNS TABLE(task JSONB, category TEXT, claim_id UUID, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  skipped_claim public.gamification_task_locks%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_category IS NULL OR p_skip_claim_id IS NULL
    OR (p_category <> 'any' AND NOT private.is_task_category(p_category)) THEN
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

REVOKE ALL ON FUNCTION private.is_task_category(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.task_pool(TEXT, UUID, TEXT[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.task_json(TEXT, TEXT, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_gamification_task_retry_safe(TEXT, UUID, TEXT[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_gamification_task_retry_safe(TEXT, UUID, TEXT[])
  TO service_role;
