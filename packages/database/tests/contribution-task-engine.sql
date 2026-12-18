-- Run only against an isolated local database after applying all migrations.
-- Covers the task categories of 20261221093000/20261221094000: direct writes, weighted votes,
-- consensus application and points. Everything rolls back at the end.
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.claim_for(p_category TEXT, p_entity TEXT, p_user UUID)
RETURNS UUID
LANGUAGE sql
AS $$
  INSERT INTO public.gamification_task_locks (category, entity_id, user_id, expires_at)
  VALUES (p_category, p_entity, p_user, now() + INTERVAL '5 minutes')
  ON CONFLICT (category, entity_id) DO UPDATE
    SET user_id = EXCLUDED.user_id, claim_id = gen_random_uuid(),
        expires_at = EXCLUDED.expires_at, consumed_at = NULL
  RETURNING claim_id;
$$;

CREATE FUNCTION pg_temp.points_of(p_user UUID)
RETURNS BIGINT
LANGUAGE sql
AS $$
  SELECT COALESCE(sum(points_awarded), 0) FROM public.audit_logs
  WHERE user_id = p_user AND points_awarded > 0 AND reverted_at IS NULL;
$$;

DO $$
DECLARE
  u1 UUID := gen_random_uuid(); u2 UUID := gen_random_uuid(); u3 UUID := gen_random_uuid();
  u4 UUID := gen_random_uuid(); u5 UUID := gen_random_uuid(); u6 UUID := gen_random_uuid();
  admin_id UUID := gen_random_uuid(); trusted_id UUID := gen_random_uuid();
  blocked_id UUID := gen_random_uuid(); unconfirmed_id UUID := gen_random_uuid();
  result RECORD;
  claim UUID;
  media_a BIGINT; media_b BIGINT; media_w BIGINT; media_r BIGINT;
  project_a BIGINT; project_b BIGINT; project_w BIGINT; project_r BIGINT;
  studio_known BIGINT; studio_new BIGINT;
  character_id UUID;
  actor_a BIGINT; actor_b BIGINT; actor_c BIGINT; actor_x BIGINT; actor_y BIGINT; actor_w BIGINT;
  actor_r BIGINT;
  role_w UUID; role_1 UUID; role_2 UUID; role_3 UUID;
  work_1 BIGINT; work_2 BIGINT;
  review_1 BIGINT; review_2 BIGINT; review_3 BIGINT;
  proposal BIGINT;
  pair TEXT;
  content_base BIGINT;
BEGIN
  INSERT INTO auth.users (id, email_confirmed_at) VALUES
    (u1, now()), (u2, now()), (u3, now()), (u4, now()), (u5, now()), (u6, now());
  INSERT INTO auth.users (id, email_confirmed_at, raw_app_meta_data)
  VALUES (admin_id, now(), '{"role":"admin"}'), (trusted_id, now(), '{"trusted":"true"}'),
    (blocked_id, now(), '{"blocked":"true"}');
  INSERT INTO auth.users (id) VALUES (unconfirmed_id);

  IF has_function_privilege('anon', 'public.submit_contribution_task(uuid, uuid, jsonb)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.submit_contribution_task(uuid, uuid, jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.submit_contribution_task(uuid, uuid, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'submit_contribution_task must be executable by service_role only';
  END IF;

  SELECT COALESCE(max(content_id), 0) + 5000 INTO content_base FROM public.media;
  INSERT INTO public.media (kind, content_id) VALUES ('movie', content_base) RETURNING id INTO media_a;
  INSERT INTO public.media (kind, content_id) VALUES ('movie', content_base + 1) RETURNING id INTO media_b;
  INSERT INTO public.media (kind, content_id) VALUES ('movie', content_base + 2) RETURNING id INTO media_w;
  INSERT INTO public.media (kind, content_id) VALUES ('movie', content_base + 3) RETURNING id INTO media_r;
  INSERT INTO public.dubbing_projects (language, media_id) VALUES ('fr-FR', media_a) RETURNING id INTO project_a;
  INSERT INTO public.dubbing_projects (language, media_id) VALUES ('fr-FR', media_b) RETURNING id INTO project_b;
  INSERT INTO public.dubbing_projects (language, media_id) VALUES ('fr-FR', media_w) RETURNING id INTO project_w;
  INSERT INTO public.dubbing_projects (language, media_id) VALUES ('fr-FR', media_r) RETURNING id INTO project_r;

  -- ===== assign_project_studio =====
  INSERT INTO public.studios (name) VALUES ('Engine Test Studio Á') RETURNING id INTO studio_known;
  claim := pg_temp.claim_for('assign_project_studio', project_a::TEXT, u1);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u1,
    '{"studio_id": 1, "studio_name": "x"}'::JSONB);
  IF result.result_status <> 'invalid_answer' THEN
    RAISE EXCEPTION 'A studio id together with a name was accepted: %', result;
  END IF;
  SELECT * INTO result FROM public.submit_contribution_task(claim, u1,
    '{"studio_name": "engine test studio a"}'::JSONB);
  IF result.result_status <> 'submitted' OR result.result_points <> 5
    OR (SELECT studio_id FROM public.dubbing_projects WHERE id = project_a) IS DISTINCT FROM studio_known
    OR (SELECT count(*) FROM public.studios WHERE public.unaccent(lower(name)) = 'engine test studio a') <> 1 THEN
    RAISE EXCEPTION 'A studio name differing only by case or accents was not reused: %', result;
  END IF;
  claim := pg_temp.claim_for('assign_project_studio', project_b::TEXT, u1);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u1,
    '{"studio_name": "Engine Brand New Studio"}'::JSONB);
  SELECT id INTO studio_new FROM public.studios WHERE name = 'Engine Brand New Studio';
  IF result.result_status <> 'submitted' OR result.result_points <> 15 OR studio_new IS NULL
    OR (SELECT studio_id FROM public.dubbing_projects WHERE id = project_b) IS DISTINCT FROM studio_new
    OR pg_temp.points_of(u1) <> 20 THEN
    RAISE EXCEPTION 'Creating a studio while assigning it did not award 5 + 10: % / %',
      result, pg_temp.points_of(u1);
  END IF;
  claim := pg_temp.claim_for('assign_project_studio', project_a::TEXT, u2);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u2,
    jsonb_build_object('studio_id', studio_new));
  IF result.result_status <> 'stale_task' THEN
    RAISE EXCEPTION 'A project that already has a studio was overwritten: %', result;
  END IF;

  -- ===== localize_character =====
  INSERT INTO public.characters (name, localized_names, created_by, updated_by)
  VALUES ('Engine test character', '{}'::JSONB, u1, u1) RETURNING id INTO character_id;
  claim := pg_temp.claim_for('localize_character', character_id::TEXT, u2);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u2,
    '{"language": "fra", "name": "x"}'::JSONB);
  IF result.result_status <> 'invalid_answer' THEN
    RAISE EXCEPTION 'An invalid language was accepted: %', result;
  END IF;
  SELECT * INTO result FROM public.submit_contribution_task(claim, u2,
    '{"language": "fr", "name": "  Personnage test "}'::JSONB);
  IF result.result_status <> 'submitted' OR result.result_points <> 5
    OR (SELECT localized_names FROM public.characters WHERE id = character_id)
      IS DISTINCT FROM '{"fr": "Personnage test"}'::JSONB THEN
    RAISE EXCEPTION 'The localized name was not written: %', result;
  END IF;
  claim := pg_temp.claim_for('localize_character', character_id::TEXT, u3);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u3,
    '{"language": "fr", "name": "Autre"}'::JSONB);
  IF result.result_status <> 'stale_task' THEN
    RAISE EXCEPTION 'An existing localized name was overwritten: %', result;
  END IF;

  -- ===== match_external_id + confirm_external_id =====
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('Engine', 'Alpha') RETURNING id INTO actor_a;
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('Engine', 'Beta') RETURNING id INTO actor_b;
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('Engine', 'Gamma') RETURNING id INTO actor_c;
  claim := pg_temp.claim_for('match_external_id', actor_a::TEXT, u1);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u1,
    '{"field":"tmdb_id","value":"987650001","verified":true,"found_name":"Engine Alpha"}'::JSONB);
  IF result.result_status <> 'submitted' OR result.result_points <> 10
    OR (SELECT tmdb_id FROM public.voice_actors WHERE id = actor_a) IS DISTINCT FROM 987650001 THEN
    RAISE EXCEPTION 'A verified external id was not written: %', result;
  END IF;
  claim := pg_temp.claim_for('match_external_id', actor_b::TEXT, u2);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u2,
    '{"field":"tmdb_id","value":"987650001","verified":true,"found_name":"Engine Alpha"}'::JSONB);
  IF result.result_status <> 'duplicate_external_id' THEN
    RAISE EXCEPTION 'An id already used by another profile was linked: %', result;
  END IF;
  claim := pg_temp.claim_for('match_external_id', actor_c::TEXT, u1);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u1,
    '{"field":"wikidata_id","value":"Q987650","verified":false,"found_name":"Someone Else"}'::JSONB);
  SELECT id INTO proposal FROM public.contribution_external_id_proposals WHERE voice_actor_id = actor_c;
  IF result.result_status <> 'submitted' OR result.result_decision <> 'proposed'
    OR result.result_points <> 0 OR proposal IS NULL
    OR (SELECT wikidata_id FROM public.voice_actors WHERE id = actor_c) IS NOT NULL THEN
    RAISE EXCEPTION 'A name mismatch did not become a proposal: %', result;
  END IF;
  claim := pg_temp.claim_for('confirm_external_id', proposal::TEXT, u1);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u1, '{"answer":"yes"}'::JSONB);
  IF result.result_status <> 'invalid_claim' THEN
    RAISE EXCEPTION 'The proposer voted on their own proposal: %', result;
  END IF;
  claim := pg_temp.claim_for('confirm_external_id', proposal::TEXT, u2);
  PERFORM * FROM public.submit_contribution_task(claim, u2, '{"answer":"yes"}'::JSONB);
  claim := pg_temp.claim_for('confirm_external_id', proposal::TEXT, u3);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u3, '{"answer":"yes"}'::JSONB);
  IF result.result_decision <> 'pending'
    OR (SELECT wikidata_id FROM public.voice_actors WHERE id = actor_c) IS NOT NULL THEN
    RAISE EXCEPTION 'Two votes decided the proposal: %', result;
  END IF;
  claim := pg_temp.claim_for('confirm_external_id', proposal::TEXT, u4);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u4, '{"answer":"yes"}'::JSONB);
  IF result.result_decision <> 'decided' OR result.result_applied IS NOT TRUE OR result.result_points <> 2
    OR (SELECT wikidata_id FROM public.voice_actors WHERE id = actor_c) IS DISTINCT FROM 'Q987650'
    OR pg_temp.points_of(u1) <> 20 + 10 + 10   -- earlier 20, the verified id 10, the confirmed proposal 10
    OR pg_temp.points_of(u2) <> 5 + 2 OR pg_temp.points_of(u3) <> 2 THEN
    RAISE EXCEPTION 'Three agreeing votes did not confirm the external id: % / % % %',
      result, pg_temp.points_of(u1), pg_temp.points_of(u2), pg_temp.points_of(u3);
  END IF;

  -- ===== confirm_work_credit: trusted weight, majority and rejection =====
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('Engine', 'Worker') RETURNING id INTO actor_w;
  INSERT INTO public.movie_characters (media_id, name) VALUES (media_w, 'Engine role') RETURNING id INTO role_w;
  INSERT INTO public.work (voice_actor_id, dubbing_project_id, movie_character_id)
  VALUES (actor_w, project_w, role_w) RETURNING id INTO work_1;
  INSERT INTO public.movie_characters (media_id, name) VALUES (media_w, 'Engine role 2') RETURNING id INTO role_1;
  INSERT INTO public.work (voice_actor_id, dubbing_project_id, movie_character_id)
  VALUES (actor_w, project_w, role_1) RETURNING id INTO work_2;

  claim := pg_temp.claim_for('confirm_work_credit', work_1::TEXT, u1);
  PERFORM * FROM public.submit_contribution_task(claim, u1, '{"answer":"yes"}'::JSONB);
  claim := pg_temp.claim_for('confirm_work_credit', work_1::TEXT, u1);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u1, '{"answer":"yes"}'::JSONB);
  IF result.result_status <> 'already_voted' THEN
    RAISE EXCEPTION 'A contributor voted twice on one credit: %', result;
  END IF;
  claim := pg_temp.claim_for('confirm_work_credit', work_1::TEXT, u2);
  PERFORM * FROM public.submit_contribution_task(claim, u2, '{"answer":"yes"}'::JSONB);
  claim := pg_temp.claim_for('confirm_work_credit', work_1::TEXT, trusted_id);
  SELECT * INTO result FROM public.submit_contribution_task(claim, trusted_id, '{"answer":"no"}'::JSONB);
  IF result.result_decision <> 'decided' OR result.result_points <> 2
    OR (SELECT reviewed_status FROM public.work WHERE id = work_1) <> 'rejected' THEN
    RAISE EXCEPTION 'A trusted vote did not count as three: %', result;
  END IF;
  IF pg_temp.points_of(u2) <> 5 + 2 THEN
    RAISE EXCEPTION 'A vote that lost the consensus earned points';
  END IF;
  claim := pg_temp.claim_for('confirm_work_credit', work_1::TEXT, u5);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u5, '{"answer":"yes"}'::JSONB);
  IF result.result_status <> 'stale_task' THEN
    RAISE EXCEPTION 'A decided credit still accepted votes: %', result;
  END IF;

  INSERT INTO public.movie_characters (media_id, name) VALUES (media_w, 'Engine role 3') RETURNING id INTO role_2;
  INSERT INTO public.work (voice_actor_id, dubbing_project_id, movie_character_id)
  VALUES (actor_w, project_w, role_2);
  INSERT INTO public.characters (name, localized_names, created_by, updated_by)
  VALUES ('Engine open character', '{}'::JSONB, u1, u1);

  claim := pg_temp.claim_for('confirm_work_credit', work_2::TEXT, u3);
  PERFORM * FROM public.submit_contribution_task(claim, u3, '{"answer":"yes"}'::JSONB);
  claim := pg_temp.claim_for('confirm_work_credit', work_2::TEXT, u4);
  PERFORM * FROM public.submit_contribution_task(claim, u4, '{"answer":"yes"}'::JSONB);
  claim := pg_temp.claim_for('confirm_work_credit', work_2::TEXT, u5);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u5, '{"answer":"yes"}'::JSONB);
  IF result.result_decision <> 'decided'
    OR (SELECT reviewed_status FROM public.work WHERE id = work_2) <> 'accepted' THEN
    RAISE EXCEPTION 'Three agreeing votes did not accept the credit: %', result;
  END IF;

  -- ===== report_duplicate_actor =====
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('Engine', 'Spare Twin') RETURNING id INTO actor_c;
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('ENGINE', 'SPARE TWIN') RETURNING id INTO actor_b;
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('Engine', 'Twin') RETURNING id INTO actor_x;
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('ENGINE', 'TWIN ') RETURNING id INTO actor_y;
  pair := least(actor_x, actor_y)::TEXT || ':' || greatest(actor_x, actor_y)::TEXT;
  IF NOT (pair = ANY (private.task_pool('report_duplicate_actor', u6, ARRAY[]::TEXT[]))) THEN
    -- The pool is a random sample; look the pair up directly to prove it is a candidate.
    IF private.task_json('report_duplicate_actor', pair, FALSE) IS NULL THEN
      RAISE EXCEPTION 'The duplicate pair % is not served', pair;
    END IF;
  END IF;
  FOR result IN SELECT * FROM (VALUES (u1), (u2), (u3)) AS voters(voter) LOOP
    claim := pg_temp.claim_for('report_duplicate_actor', pair, result.voter);
    PERFORM * FROM public.submit_contribution_task(claim, result.voter, '{"answer":"same"}'::JSONB);
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM public.contribution_decisions
    WHERE category = 'report_duplicate_actor' AND entity_id = pair AND outcome = 'same' AND applied
  ) THEN
    RAISE EXCEPTION 'Three same-person votes did not reach the admin merge list';
  END IF;

  -- ===== review_wikipedia_credit =====
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('Engine', 'Reviewed') RETURNING id INTO actor_r;
  INSERT INTO public.movie_characters (media_id, name) VALUES (media_r, 'Role one') RETURNING id INTO role_1;
  INSERT INTO public.movie_characters (media_id, name) VALUES (media_r, 'Role two') RETURNING id INTO role_2;
  INSERT INTO public.movie_characters (media_id, name) VALUES (media_r, 'Role three') RETURNING id INTO role_3;
  INSERT INTO public.wikipedia_credit_review
    (content_type, content_id, language, wikipedia_language, page_id, revision_id, evidence, reason)
  SELECT 'movie', content_base + 3, 'fr-FR', 'fr', 910000 + n, 910000 + n,
    jsonb_build_object('actor_id', NULL, 'firstname', 'Engine', 'lastname', 'Reviewed',
      'role_name', NULL, 'original_actor', '', 'role_reference', NULL,
      'source_character_name', 'Role ' || n),
    'cast_match'
  FROM generate_series(1, 4) AS n;
  SELECT min(id), min(id) + 1, min(id) + 2 INTO review_1, review_2, review_3
  FROM public.wikipedia_credit_review WHERE page_id BETWEEN 910001 AND 910004;

  -- 2-2-2 over three roles: nobody reaches 3, the sixth vote escalates to the admins.
  FOR result IN SELECT * FROM (VALUES (u1, role_1), (u2, role_1), (u3, role_2), (u4, role_2),
      (u5, role_3), (u6, role_3)) AS voters(voter, picked) LOOP
    claim := pg_temp.claim_for('review_wikipedia_credit', review_2::TEXT, result.voter);
    PERFORM * FROM public.submit_contribution_task(claim, result.voter,
      jsonb_build_object('answer', result.picked::TEXT));
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM public.contribution_decisions
    WHERE category = 'review_wikipedia_credit' AND entity_id = review_2::TEXT
      AND outcome = 'escalated' AND NOT applied
  ) OR EXISTS (
    SELECT 1 FROM public.wikipedia_credit_review WHERE id = review_2 AND resolved_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'A split vote was not escalated to the admins';
  END IF;

  -- Without a registered admin account a decision is stored but not applied.
  claim := pg_temp.claim_for('review_wikipedia_credit', review_3::TEXT, u1);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u1,
    jsonb_build_object('answer', 'not-a-role'));
  IF result.result_status <> 'invalid_answer' THEN
    RAISE EXCEPTION 'A role outside the review candidates was accepted: %', result;
  END IF;
  FOR result IN SELECT * FROM (VALUES (u1), (u2), (u3)) AS voters(voter) LOOP
    claim := pg_temp.claim_for('review_wikipedia_credit', review_3::TEXT, result.voter);
    PERFORM * FROM public.submit_contribution_task(claim, result.voter, '{"answer":"none"}'::JSONB);
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM public.contribution_decisions
    WHERE category = 'review_wikipedia_credit' AND entity_id = review_3::TEXT
      AND outcome = 'none' AND NOT applied AND note LIKE 'No admin account%'
  ) THEN
    RAISE EXCEPTION 'A decision without an admin account was applied or lost';
  END IF;

  -- With a registered admin account the existing admin function applies the consensus.
  INSERT INTO private.contribution_consensus_actor (user_id) VALUES (admin_id);
  claim := pg_temp.claim_for('review_wikipedia_credit', review_1::TEXT, u2);
  PERFORM * FROM public.submit_contribution_task(claim, u2, jsonb_build_object('answer', role_1::TEXT));
  claim := pg_temp.claim_for('review_wikipedia_credit', review_1::TEXT, u3);
  PERFORM * FROM public.submit_contribution_task(claim, u3, jsonb_build_object('answer', role_1::TEXT));
  claim := pg_temp.claim_for('review_wikipedia_credit', review_1::TEXT, u4);
  SELECT * INTO result FROM public.submit_contribution_task(claim, u4, jsonb_build_object('answer', role_1::TEXT));
  IF result.result_decision <> 'decided' OR result.result_points <> 5
    OR NOT EXISTS (SELECT 1 FROM public.wikipedia_credit_review WHERE id = review_1 AND resolved_at IS NOT NULL
      AND resolved_by = admin_id)
    OR NOT EXISTS (SELECT 1 FROM public.contribution_decisions
      WHERE category = 'review_wikipedia_credit' AND entity_id = review_1::TEXT AND applied) THEN
    RAISE EXCEPTION 'Three agreeing votes did not publish the credit: % / %', result,
      (SELECT note FROM public.contribution_decisions
        WHERE category = 'review_wikipedia_credit' AND entity_id = review_1::TEXT);
  END IF;

  -- ===== revert from the audit log =====
  DECLARE
    audit_id UUID;
    before_points BIGINT;
    reverted TEXT;
  BEGIN
    BEGIN
      PERFORM public.revert_contribution_audit(u1, gen_random_uuid());
      RAISE EXCEPTION 'A non-admin reverted a contribution';
    EXCEPTION WHEN insufficient_privilege THEN
      NULL;
    END;
    SELECT id INTO audit_id FROM public.audit_logs
    WHERE user_id = u1 AND action = 'assigned_studio' AND entity_id = project_a::TEXT;
    before_points := pg_temp.points_of(u1);
    reverted := public.revert_contribution_audit(admin_id, audit_id);
    IF reverted <> 'reverted'
      OR (SELECT studio_id FROM public.dubbing_projects WHERE id = project_a) IS NOT NULL
      OR pg_temp.points_of(u1) <> before_points - 5 THEN
      RAISE EXCEPTION 'Reverting a studio assignment did not restore the project and the points: % % %',
        audit_id, (SELECT studio_id FROM public.dubbing_projects WHERE id = project_a),
        pg_temp.points_of(u1) - before_points;
    END IF;
    reverted := public.revert_contribution_audit(admin_id, audit_id);
    IF reverted <> 'already_reverted' THEN
      RAISE EXCEPTION 'A contribution was reverted twice';
    END IF;
    -- A later edit is never overwritten.
    SELECT id INTO audit_id FROM public.audit_logs
    WHERE user_id = u1 AND action = 'added_external_id' AND entity_id = actor_a::TEXT;
    UPDATE public.voice_actors SET tmdb_id = 987650999 WHERE id = actor_a;
    reverted := public.revert_contribution_audit(admin_id, audit_id);
    IF reverted <> 'state_changed'
      OR (SELECT tmdb_id FROM public.voice_actors WHERE id = actor_a) <> 987650999 THEN
      RAISE EXCEPTION 'Reverting overwrote a value edited since the contribution';
    END IF;
    SELECT id INTO audit_id FROM public.audit_logs
    WHERE user_id = u2 AND action = 'added_localized_name' AND entity_id = character_id::TEXT;
    reverted := public.revert_contribution_audit(admin_id, audit_id);
    IF reverted <> 'reverted'
      OR (SELECT localized_names FROM public.characters WHERE id = character_id) <> '{}'::JSONB THEN
      RAISE EXCEPTION 'Reverting a localized name did not clear it';
    END IF;
  END;

  -- ===== eligibility =====
  BEGIN
    claim := pg_temp.claim_for('confirm_work_credit', work_1::TEXT, blocked_id);
    PERFORM * FROM public.submit_contribution_task(claim, blocked_id, '{"answer":"yes"}'::JSONB);
    RAISE EXCEPTION 'A blocked account was allowed to contribute';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    claim := pg_temp.claim_for('confirm_work_credit', work_1::TEXT, unconfirmed_id);
    PERFORM * FROM public.submit_contribution_task(claim, unconfirmed_id, '{"answer":"yes"}'::JSONB);
    RAISE EXCEPTION 'An account without a confirmed email was allowed to contribute';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  -- ===== claims: every category is served and "any" falls through empty ones =====
  FOR result IN SELECT unnest(ARRAY['assign_project_studio', 'localize_character',
      'match_external_id', 'review_wikipedia_credit', 'confirm_work_credit',
      'report_duplicate_actor', 'enrich_voice_actor']) AS category_name LOOP
    IF (SELECT task FROM public.claim_gamification_task(result.category_name, u6)) IS NULL THEN
      RAISE EXCEPTION 'No task was served for %', result.category_name;
    END IF;
    DELETE FROM public.gamification_task_locks WHERE user_id = u6;
  END LOOP;
  -- "any" gives every category with something left the same chance and skips empty ones
  -- (confirm_external_id has no proposal waiting here): no draw may come back empty, no
  -- category may take a big share (the old mix gave studios or actors half of the draws).
  DECLARE
    drawn_category TEXT;
    category_counts JSONB := '{}'::JSONB;
    most_drawn INTEGER;
  BEGIN
    FOR draw IN 1..90 LOOP
      SELECT drawn.category INTO drawn_category FROM public.claim_gamification_task('any', u6) AS drawn
      WHERE drawn.task IS NOT NULL;
      IF drawn_category IS NULL THEN
        RAISE EXCEPTION '"any" returned no task at draw %', draw;
      END IF;
      category_counts := jsonb_set(category_counts, ARRAY[drawn_category],
        to_jsonb(COALESCE((category_counts ->> drawn_category)::INTEGER, 0) + 1));
      DELETE FROM public.gamification_task_locks WHERE user_id = u6;
    END LOOP;
    SELECT max(value::INTEGER) INTO most_drawn FROM jsonb_each_text(category_counts);
    IF most_drawn > 36 OR (SELECT count(*) FROM jsonb_object_keys(category_counts)) < 6 THEN
      RAISE EXCEPTION '"any" is unevenly spread over the categories: %', category_counts;
    END IF;
  END;
  BEGIN
    PERFORM * FROM public.claim_gamification_task('made_up_category', u6);
    RAISE EXCEPTION 'A made-up category was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Invalid task claim request' THEN
      RAISE;
    END IF;
  END;
END;
$$;

ROLLBACK;
