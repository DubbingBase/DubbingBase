BEGIN;

DO $$
DECLARE
  v_admin uuid := 'bdec115b-d393-484c-ab7f-c3b21ffed009';
  v_user uuid := '128c478a-148b-4bdd-8bda-737acd08b959';
  v_review_id bigint;
  v_work_id bigint;
  v_media_id bigint;
  v_result jsonb;
  v_role uuid;
  v_evidence jsonb := '[{"firstname":"Editorial","lastname":"Fixture","original_actor":"Original Actor","source_character_name":"Character"}]';
BEGIN
  INSERT INTO auth.users (id, raw_app_meta_data) VALUES (v_admin, '{"role":"admin"}'), (v_user, '{}');

  IF has_function_privilege('authenticated', 'public.resolve_wikipedia_credit_review(uuid,bigint,text,uuid,text,bigint,bigint,bigint)', 'EXECUTE') THEN
    RAISE EXCEPTION 'A public role can review a Wikipedia credit';
  END IF;

  PERFORM public.apply_wikipedia_credits(991234568, 'movie', 'fr-FR', 'fr', 123, 900, v_evidence);
  SELECT id INTO STRICT v_review_id FROM public.wikipedia_credit_review WHERE content_id = 991234568;

  BEGIN
    PERFORM public.resolve_wikipedia_credit_review(v_user, v_review_id, 'publish', NULL, 'Character', NULL, NULL, NULL);
    RAISE EXCEPTION 'Expected review without an admin to fail';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    PERFORM public.resolve_wikipedia_credit_review(v_admin, v_review_id, 'publish',
      '00230081-aad8-4c65-baa9-b9506717f827', NULL, NULL, NULL, NULL);
    RAISE EXCEPTION 'Expected a role outside this title to fail';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
  IF private.find_media_id('movie', 991234568) IS NOT NULL THEN
    RAISE EXCEPTION 'A failed review published media';
  END IF;

  v_work_id := public.resolve_wikipedia_credit_review(v_admin, v_review_id, 'publish', NULL, 'Character', NULL, NULL, 42);
  v_media_id := private.find_media_id('movie', 991234568);
  SELECT id INTO STRICT v_role FROM public.movie_characters WHERE media_id = v_media_id AND name = 'Character';
  IF v_work_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.work WHERE id = v_work_id AND movie_character_id = v_role
      AND actor_id = 42 AND public.character_name(work) = 'Character' AND work.character_label_id IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.wikipedia_credit_review WHERE id = v_review_id
      AND work_id = v_work_id AND resolution = 'published' AND resolved_by = v_admin
  ) THEN
    RAISE EXCEPTION 'Review did not publish a linked credit and record its resolution';
  END IF;

  v_result := public.apply_wikipedia_credits(991234568, 'movie', 'fr-FR', 'fr', 123, 900, v_evidence);
  IF v_result->>'credits_pending' <> '0' OR v_result->>'credits_added' <> '0' THEN
    RAISE EXCEPTION 'Import reopened a reviewed credit: %', v_result;
  END IF;

  PERFORM public.apply_extracted_credits(991234568, 'movie', 'fr-CA',
    '[{"firstname":"Editorial","lastname":"Fixture","actor_id":42,"character_name":"Localized character"}]');
  SELECT work.id INTO STRICT v_work_id
  FROM public.work JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
  WHERE project.media_id = v_media_id AND project.language = 'fr-CA';
  PERFORM public.apply_wikipedia_credits(991234568, 'movie', 'fr-CA', 'fr', 123, 900, v_evidence);
  SELECT id INTO STRICT v_review_id FROM public.wikipedia_credit_review
  WHERE content_id = 991234568 AND language = 'fr-CA';
  IF public.resolve_wikipedia_credit_review(v_admin, v_review_id, 'publish', v_role, NULL, NULL, v_work_id, NULL)
    IS DISTINCT FROM v_work_id THEN
    RAISE EXCEPTION 'Review did not reuse the existing credit ID';
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM public.work WHERE id = v_work_id AND movie_character_id = v_role
        AND public.saved_credit_character_name(work) = 'Localized character'
    ) THEN
    RAISE EXCEPTION 'Review changed a localized label or created a duplicate instead of linking';
  END IF;

  PERFORM public.apply_wikipedia_credits(991234570, 'tv', 'fr-FR', 'fr', 123, 900, v_evidence);
  SELECT id INTO STRICT v_review_id FROM public.wikipedia_credit_review WHERE content_id = 991234570;
  v_work_id := public.resolve_wikipedia_credit_review(v_admin, v_review_id, 'publish', NULL, 'Show role', NULL, NULL, NULL);
  IF NOT EXISTS (SELECT 1 FROM public.work WHERE id = v_work_id AND show_character_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Review did not publish the show credit with a role';
  END IF;

  PERFORM public.apply_wikipedia_credits(991234571, 'video_game', 'fr-FR', 'fr', 123, 900, v_evidence);
  SELECT id INTO STRICT v_review_id FROM public.wikipedia_credit_review WHERE content_id = 991234571;
  v_work_id := public.resolve_wikipedia_credit_review(v_admin, v_review_id, 'publish', NULL, 'Game role', NULL, NULL, NULL);
  IF NOT EXISTS (SELECT 1 FROM public.work WHERE id = v_work_id AND game_character_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Review did not publish the game credit with a role';
  END IF;

  PERFORM public.apply_wikipedia_credits(991234569, 'movie', 'fr-FR', 'fr', 123, 901, v_evidence);
  SELECT id INTO STRICT v_review_id FROM public.wikipedia_credit_review WHERE content_id = 991234569;
  PERFORM public.resolve_wikipedia_credit_review(v_admin, v_review_id, 'dismiss', NULL, NULL, NULL, NULL, NULL);
  v_result := public.apply_wikipedia_credits(991234569, 'movie', 'fr-FR', 'fr', 123, 901,
    jsonb_build_array((v_evidence->0) || '{"role_name":"Character","role_reference":"71","actor_id":42}'::jsonb));
  IF v_result->>'credits_added' <> '0' OR v_result->>'credits_pending' <> '0' THEN
    RAISE EXCEPTION 'A provider refresh republished a dismissed source credit: %', v_result;
  END IF;
  IF private.find_media_id('movie', 991234569) IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM public.wikipedia_credit_review WHERE id = v_review_id AND resolution = 'dismissed'
  ) THEN
    RAISE EXCEPTION 'Dismissed review created media or was left pending';
  END IF;
END;
$$;

ROLLBACK;
