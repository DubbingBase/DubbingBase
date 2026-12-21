-- A consensus no longer applies Wikipedia credit reviews itself.
--
-- 20261221094000_contribution_task_answers.sql applied a decided review_wikipedia_credit by running
-- resolve_wikipedia_credit_review as an administrator account (a registered
-- private.contribution_consensus_actor, or an admin who voted for the winning answer). That made
-- catalog writes appear to come from an administrator who decided nothing, and needed a manual
-- production setup. Now the decision is stored with applied = false and the review stays open:
-- an administrator resolves it in the admin queue. Voters of the winning answer are still
-- credited, and the other categories are unchanged.
--
-- Rollback: restore the previous submit_contribution_task body from
-- 20261221094000_contribution_task_answers.sql and recreate
-- private.contribution_consensus_actor (singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
-- user_id UUID NOT NULL REFERENCES auth.users (id), RLS-free, REVOKE ALL FROM PUBLIC, anon,
-- authenticated). The dropped table only ever held the registered account id, no other data.
-- Decisions already stored keep their state.
--
-- CREATE OR REPLACE keeps the owner, the grants and the comment of the function.

CREATE OR REPLACE FUNCTION public.submit_contribution_task(
  p_claim_id UUID,
  p_user_id UUID,
  p_answer JSONB
)
RETURNS TABLE(
  result_status TEXT,
  result_points INTEGER,
  result_decision TEXT,
  result_category TEXT,
  result_applied BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim public.gamification_task_locks%ROWTYPE;
  v_entity BIGINT;
  v_points INTEGER := 0;
  v_vote_points INTEGER;
  v_text TEXT;
  v_name TEXT;
  v_lang TEXT;
  v_field TEXT;
  v_value TEXT;
  v_studio_id BIGINT;
  v_created BOOLEAN := FALSE;
  v_winner TEXT;
  v_decision TEXT := 'pending';
  v_applied BOOLEAN := FALSE;
  v_note TEXT;
  v_vote_count INTEGER;
  v_rows INTEGER;
  v_proposal public.contribution_external_id_proposals%ROWTYPE;
  v_voter RECORD;
BEGIN
  IF p_claim_id IS NULL OR p_user_id IS NULL OR p_answer IS NULL
    OR jsonb_typeof(p_answer) <> 'object' THEN
    RETURN QUERY SELECT 'invalid_answer', 0, NULL::TEXT, NULL::TEXT, FALSE;
    RETURN;
  END IF;

  PERFORM private.assert_contributor(p_user_id);

  SELECT claim.* INTO v_claim
  FROM public.gamification_task_locks AS claim
  WHERE claim.claim_id = p_claim_id AND claim.user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_claim.consumed_at IS NOT NULL
    OR v_claim.expires_at <= clock_timestamp()
    OR v_claim.category IN ('enrich_voice_actor', 'enrich_studio')
    OR NOT private.is_task_category(v_claim.category) THEN
    RETURN QUERY SELECT 'invalid_claim', 0, NULL::TEXT, v_claim.category, FALSE;
    RETURN;
  END IF;

  -- ===== Direct writes =====
  IF v_claim.category = 'assign_project_studio' THEN
    v_entity := v_claim.entity_id::BIGINT;
    IF (p_answer ? 'studio_id') = (p_answer ? 'studio_name') THEN
      RETURN QUERY SELECT 'invalid_answer', 0, NULL::TEXT, v_claim.category, FALSE;
      RETURN;
    END IF;

    PERFORM 1 FROM public.dubbing_projects AS dp
    WHERE dp.id = v_entity AND dp.studio_id IS NULL FOR UPDATE;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'stale_task', 0, NULL::TEXT, v_claim.category, FALSE;
      RETURN;
    END IF;

    IF p_answer ? 'studio_id' THEN
      IF jsonb_typeof(p_answer -> 'studio_id') <> 'number' THEN
        RETURN QUERY SELECT 'invalid_answer', 0, NULL::TEXT, v_claim.category, FALSE;
        RETURN;
      END IF;
      SELECT studio.id INTO v_studio_id FROM public.studios AS studio
      WHERE studio.id = (p_answer ->> 'studio_id')::BIGINT;
      IF v_studio_id IS NULL THEN
        RETURN QUERY SELECT 'invalid_answer', 0, NULL::TEXT, v_claim.category, FALSE;
        RETURN;
      END IF;
    ELSE
      v_name := btrim(p_answer ->> 'studio_name');
      IF v_name IS NULL OR length(v_name) NOT BETWEEN 1 AND 200 THEN
        RETURN QUERY SELECT 'invalid_answer', 0, NULL::TEXT, v_claim.category, FALSE;
        RETURN;
      END IF;
      -- A studio whose name only differs by case or accents is reused, never duplicated.
      SELECT studio.id INTO v_studio_id FROM public.studios AS studio
      WHERE public.unaccent(lower(btrim(studio.name))) = public.unaccent(lower(v_name))
      ORDER BY studio.id LIMIT 1;
      IF v_studio_id IS NULL THEN
        INSERT INTO public.studios (name) VALUES (v_name) RETURNING id INTO v_studio_id;
        v_created := TRUE;
      END IF;
    END IF;

    UPDATE public.dubbing_projects AS dp SET studio_id = v_studio_id WHERE dp.id = v_entity;
    PERFORM private.award_contribution_points(p_user_id, 'dubbing_project', v_entity::TEXT,
      'assigned_studio', jsonb_build_object('studio_id', NULL),
      jsonb_build_object('studio_id', v_studio_id), 5);
    v_points := 5;
    IF v_created THEN
      PERFORM private.award_contribution_points(p_user_id, 'studio', v_studio_id::TEXT,
        'created_studio', NULL, jsonb_build_object('name', v_name), 10);
      v_points := v_points + 10;
    END IF;
    v_applied := TRUE;

  ELSIF v_claim.category = 'localize_character' THEN
    v_lang := lower(btrim(p_answer ->> 'language'));
    v_name := btrim(p_answer ->> 'name');
    IF v_lang IS NULL OR v_lang !~ '^[a-z]{2}$' OR v_name IS NULL
      OR length(v_name) NOT BETWEEN 1 AND 200 THEN
      RETURN QUERY SELECT 'invalid_answer', 0, NULL::TEXT, v_claim.category, FALSE;
      RETURN;
    END IF;
    UPDATE public.characters AS c
    SET localized_names = jsonb_build_object(v_lang, v_name),
        updated_by = p_user_id, updated_at = clock_timestamp()
    WHERE c.id = v_claim.entity_id::UUID
      AND (c.localized_names IS NULL OR c.localized_names = '{}'::JSONB);
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RETURN QUERY SELECT 'stale_task', 0, NULL::TEXT, v_claim.category, FALSE;
      RETURN;
    END IF;
    PERFORM private.award_contribution_points(p_user_id, 'character', v_claim.entity_id,
      'added_localized_name', '{}'::JSONB, jsonb_build_object(v_lang, v_name), 5);
    v_points := 5;
    v_applied := TRUE;

  ELSIF v_claim.category = 'match_external_id' THEN
    v_entity := v_claim.entity_id::BIGINT;
    v_field := p_answer ->> 'field';
    v_value := p_answer ->> 'value';
    IF v_field NOT IN ('tmdb_id', 'wikidata_id')
      OR (v_field = 'tmdb_id' AND v_value !~ '^[1-9][0-9]{0,11}$')
      OR (v_field = 'wikidata_id' AND v_value !~ '^Q[1-9][0-9]{0,11}$')
      OR jsonb_typeof(p_answer -> 'verified') IS DISTINCT FROM 'boolean' THEN
      RETURN QUERY SELECT 'invalid_answer', 0, NULL::TEXT, v_claim.category, FALSE;
      RETURN;
    END IF;
    PERFORM 1 FROM public.voice_actors AS va
    WHERE va.id = v_entity AND va.tmdb_id IS NULL AND va.wikidata_id IS NULL FOR UPDATE;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'stale_task', 0, NULL::TEXT, v_claim.category, FALSE;
      RETURN;
    END IF;
    -- The same id on another profile means one of the two is a duplicate: do not link it.
    IF EXISTS (
      SELECT 1 FROM public.voice_actors AS other
      WHERE other.id <> v_entity
        AND ((v_field = 'tmdb_id' AND other.tmdb_id = v_value::BIGINT)
          OR (v_field = 'wikidata_id' AND other.wikidata_id = v_value))
    ) THEN
      RETURN QUERY SELECT 'duplicate_external_id', 0, NULL::TEXT, v_claim.category, FALSE;
      RETURN;
    END IF;

    IF (p_answer ->> 'verified')::BOOLEAN THEN
      IF v_field = 'tmdb_id' THEN
        UPDATE public.voice_actors AS va SET tmdb_id = v_value::BIGINT, updated_by = p_user_id
        WHERE va.id = v_entity;
      ELSE
        UPDATE public.voice_actors AS va SET wikidata_id = v_value, updated_by = p_user_id
        WHERE va.id = v_entity;
      END IF;
      PERFORM private.award_contribution_points(p_user_id, 'voice_actor', v_entity::TEXT,
        'added_external_id', jsonb_build_object(v_field, NULL),
        jsonb_build_object(v_field, v_value), 10);
      v_points := 10;
      v_applied := TRUE;
    ELSE
      -- The name did not match automatically: other contributors confirm or reject it.
      INSERT INTO public.contribution_external_id_proposals
        (voice_actor_id, field, value, found_name, proposed_by)
      VALUES (v_entity, v_field, v_value, left(p_answer ->> 'found_name', 200), p_user_id)
      ON CONFLICT (voice_actor_id, field, value) DO NOTHING;
      v_decision := 'proposed';
    END IF;

  -- ===== Votes =====
  ELSE
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('contribution-vote:' || v_claim.category || ':' || v_claim.entity_id, 0));

    v_text := p_answer ->> 'answer';
    IF v_text IS NULL OR NOT (
      (v_claim.category = 'review_wikipedia_credit' AND (v_text = 'none' OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
          COALESCE(private.task_json(v_claim.category, v_claim.entity_id, FALSE) -> 'roles', '[]'::JSONB)
        ) AS role WHERE role ->> 'id' = v_text)))
      OR (v_claim.category IN ('confirm_work_credit', 'confirm_external_id') AND v_text IN ('yes', 'no'))
      OR (v_claim.category = 'report_duplicate_actor' AND v_text IN ('same', 'different'))
    ) THEN
      RETURN QUERY SELECT 'invalid_answer', 0, NULL::TEXT, v_claim.category, FALSE;
      RETURN;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.contribution_decisions AS d
      WHERE d.category = v_claim.category AND d.entity_id = v_claim.entity_id
    ) OR private.task_json(v_claim.category, v_claim.entity_id, FALSE) IS NULL THEN
      RETURN QUERY SELECT 'stale_task', 0, NULL::TEXT, v_claim.category, FALSE;
      RETURN;
    END IF;

    IF v_claim.category = 'confirm_external_id' THEN
      SELECT pr.* INTO v_proposal FROM public.contribution_external_id_proposals AS pr
      WHERE pr.id = v_claim.entity_id::BIGINT;
      IF v_proposal.proposed_by = p_user_id THEN
        RETURN QUERY SELECT 'invalid_claim', 0, NULL::TEXT, v_claim.category, FALSE;
        RETURN;
      END IF;
    END IF;

    INSERT INTO public.contribution_votes (category, entity_id, user_id, answer, weight)
    VALUES (v_claim.category, v_claim.entity_id, p_user_id, v_text,
      private.contribution_vote_weight(p_user_id))
    ON CONFLICT ON CONSTRAINT contribution_votes_pkey DO NOTHING;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RETURN QUERY SELECT 'already_voted', 0, NULL::TEXT, v_claim.category, FALSE;
      RETURN;
    END IF;

    v_vote_points := CASE v_claim.category
      WHEN 'review_wikipedia_credit' THEN 5 ELSE 2 END;

    SELECT vote.answer INTO v_winner
    FROM public.contribution_votes AS vote
    WHERE vote.category = v_claim.category AND vote.entity_id = v_claim.entity_id
    GROUP BY vote.answer
    HAVING sum(vote.weight) >= 3
    ORDER BY sum(vote.weight) DESC, min(vote.created_at)
    LIMIT 1;

    IF v_winner IS NOT NULL THEN
      v_decision := 'decided';
      v_applied := TRUE;

      IF v_claim.category = 'review_wikipedia_credit' THEN
        -- The consensus never writes catalog data on behalf of an administrator: the decision is
        -- stored and the review stays open for an administrator to resolve in the admin queue.
        v_applied := FALSE;
        v_note := 'Waiting for an administrator to resolve the review';

      ELSIF v_claim.category = 'confirm_work_credit' THEN
        UPDATE public.work AS w
        SET reviewed_status = CASE WHEN v_winner = 'yes' THEN 'accepted' ELSE 'rejected' END
        WHERE w.id = v_claim.entity_id::BIGINT AND w.reviewed_status = 'waiting';
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows = 0 THEN
          v_applied := FALSE;
          v_note := 'The credit is no longer waiting for review';
        END IF;

      ELSIF v_claim.category = 'confirm_external_id' AND v_winner = 'yes' THEN
        IF v_proposal.field = 'tmdb_id' THEN
          UPDATE public.voice_actors AS va SET tmdb_id = v_proposal.value::BIGINT
          WHERE va.id = v_proposal.voice_actor_id AND va.tmdb_id IS NULL AND va.wikidata_id IS NULL;
        ELSE
          UPDATE public.voice_actors AS va SET wikidata_id = v_proposal.value
          WHERE va.id = v_proposal.voice_actor_id AND va.tmdb_id IS NULL AND va.wikidata_id IS NULL;
        END IF;
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows = 0 THEN
          v_applied := FALSE;
          v_note := 'The voice actor already has an external id';
        ELSE
          PERFORM private.award_contribution_points(v_proposal.proposed_by, 'voice_actor',
            v_proposal.voice_actor_id::TEXT, 'added_external_id',
            jsonb_build_object(v_proposal.field, NULL),
            jsonb_build_object(v_proposal.field, v_proposal.value), 10);
        END IF;
      END IF;

      INSERT INTO public.contribution_decisions (category, entity_id, outcome, applied, note)
      VALUES (v_claim.category, v_claim.entity_id, v_winner, v_applied, v_note);

      FOR v_voter IN
        SELECT vote.user_id FROM public.contribution_votes AS vote
        WHERE vote.category = v_claim.category AND vote.entity_id = v_claim.entity_id
          AND vote.answer = v_winner
      LOOP
        PERFORM private.award_contribution_points(v_voter.user_id,
          CASE v_claim.category
            WHEN 'review_wikipedia_credit' THEN 'wikipedia_credit_review'
            WHEN 'confirm_work_credit' THEN 'work'
            ELSE 'voice_actor' END,
          v_claim.entity_id,
          CASE v_claim.category
            WHEN 'review_wikipedia_credit' THEN 'voted_credit_role'
            WHEN 'confirm_work_credit' THEN 'voted_credit_review'
            WHEN 'report_duplicate_actor' THEN 'voted_duplicate'
            ELSE 'voted_external_id' END,
          NULL, jsonb_build_object('answer', v_winner), v_vote_points);
        IF v_voter.user_id = p_user_id THEN
          v_points := v_vote_points;
        END IF;
      END LOOP;
    ELSE
      SELECT count(*) INTO v_vote_count FROM public.contribution_votes AS vote
      WHERE vote.category = v_claim.category AND vote.entity_id = v_claim.entity_id;
      IF v_vote_count >= 6 THEN
        v_decision := 'escalated';
        INSERT INTO public.contribution_decisions (category, entity_id, outcome, applied, note)
        VALUES (v_claim.category, v_claim.entity_id, 'escalated', FALSE,
          'No answer reached a weight of 3 after 6 votes');
      END IF;
    END IF;
  END IF;

  UPDATE public.gamification_task_locks AS claim
  SET consumed_at = clock_timestamp()
  WHERE claim.claim_id = p_claim_id AND claim.user_id = p_user_id AND claim.consumed_at IS NULL;

  RETURN QUERY SELECT 'submitted', v_points, v_decision, v_claim.category, v_applied;
END;
$$;

DROP TABLE private.contribution_consensus_actor;
