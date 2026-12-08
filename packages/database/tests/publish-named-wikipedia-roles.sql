BEGIN;

DO $$
DECLARE
  v_admin uuid := 'e514aa48-72ef-419e-8aa2-fe70c406879d';
  v_content bigint := 991234599;
  v_review public.wikipedia_credit_review%ROWTYPE;
  v_target uuid;
  v_work_id bigint;
  v_result jsonb;
  v_named jsonb := '{"firstname":"Jean-Philippe","lastname":"Puymartin","original_actor":"Tom Cruise",
    "source_character_name":"Curtis Markson, interprétant Digger Rockwell",
    "source_role_name":"Curtis Markson, interprétant Digger Rockwell","actor_id":18}';
  v_missing jsonb := '{"firstname":"Mélissa","lastname":"Berard","source_character_name":"?"}';
  v_remove jsonb := '{"firstname":"Mélissa","lastname":"Berard","source_character_name":"Hannah","source_role_name":"Hannah"}';
BEGIN
  INSERT INTO auth.users (id, raw_app_meta_data) VALUES (v_admin, '{"role":"admin"}');

  -- A previous importer queued the same evidence without a publishable source role.
  PERFORM public.apply_wikipedia_credits(v_content, 'movie', 'fr-FR', 'fr', 123, 899,
    jsonb_build_array(v_named - 'source_role_name'));
  v_result := public.apply_wikipedia_credits(v_content, 'movie', 'fr-FR', 'fr', 123, 900,
    jsonb_build_array(v_named, v_missing));
  IF v_result->>'credits_added' <> '1' OR v_result->>'credits_pending' <> '2' THEN
    RAISE EXCEPTION 'Expected only the named role to publish provisionally: %', v_result;
  END IF;

  SELECT * INTO STRICT v_review FROM public.wikipedia_credit_review
  WHERE content_id = v_content AND evidence->>'firstname' = 'Jean-Philippe';
  IF v_review.revision_id <> 899 OR v_review.work_id IS NULL OR v_review.provisional_role_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.work JOIN public.movie_characters AS role ON role.id = work.movie_character_id
    WHERE work.id = v_review.work_id AND role.id = v_review.provisional_role_id
      AND role.name = v_named->>'source_role_name' AND role.tmdb_cast_id IS NULL
      AND role.character_id IS NULL AND work.actor_id = 18
  ) THEN
    RAISE EXCEPTION 'A provisional credit lost its source name or guessed a provider/global relationship';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.wikipedia_credit_review
    WHERE content_id = v_content AND evidence->>'firstname' = 'Mélissa' AND work_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'A placeholder was published as a role';
  END IF;

  INSERT INTO public.votes (user_id, work_id, vote_type) VALUES (v_admin, v_review.work_id, 'up');
  INSERT INTO public.movie_characters (media_id, name, tmdb_cast_id, created_by, updated_by)
  VALUES (private.find_media_id('movie', v_content), 'Curtis Markson', 23, v_admin, v_admin)
  RETURNING id INTO v_target;
  v_work_id := public.resolve_wikipedia_credit_review(
    v_admin, v_review.id, 'publish', v_target, NULL, NULL, NULL, NULL
  );
  IF v_work_id IS DISTINCT FROM v_review.work_id OR NOT EXISTS (
    SELECT 1 FROM public.work WHERE id = v_work_id AND movie_character_id = v_target
  ) OR NOT EXISTS (
    SELECT 1 FROM public.votes WHERE user_id = v_admin AND work_id = v_work_id
  ) OR NOT EXISTS (
    SELECT 1 FROM public.audit_logs WHERE entity_type = 'work' AND entity_id = v_work_id::text
      AND user_id = v_admin AND new_value->>'movie_character_id' = v_target::text
  ) OR EXISTS (
    SELECT 1 FROM public.movie_characters WHERE id = v_review.provisional_role_id
  ) THEN
    RAISE EXCEPTION 'Review did not move the same credit, preserve its vote and audit the move, or clean up the unused role';
  END IF;

  v_result := public.apply_wikipedia_credits(v_content, 'movie', 'fr-FR', 'fr', 123, 901,
    jsonb_build_array(v_named || '{"role_name":"Curtis Markson","role_reference":"23"}'::jsonb));
  IF v_result->>'credits_added' <> '0' OR v_result->>'credits_overlapped' <> '1' THEN
    RAISE EXCEPTION 'Reimport duplicated an edited provisional assignment: %', v_result;
  END IF;

  PERFORM public.apply_wikipedia_credits(v_content, 'movie', 'fr-FR', 'fr', 123, 901, jsonb_build_array(v_remove));
  SELECT * INTO STRICT v_review FROM public.wikipedia_credit_review
  WHERE content_id = v_content AND evidence->>'source_role_name' = 'Hannah';
  PERFORM public.resolve_wikipedia_credit_review(v_admin, v_review.id, 'remove', NULL, NULL, NULL, NULL, NULL);
  v_result := public.apply_wikipedia_credits(v_content, 'movie', 'fr-FR', 'fr', 123, 902, jsonb_build_array(v_remove));
  IF v_result->>'credits_added' <> '0'
    OR EXISTS (SELECT 1 FROM public.work WHERE id = v_review.work_id)
    OR EXISTS (SELECT 1 FROM public.movie_characters WHERE id = v_review.provisional_role_id) THEN
    RAISE EXCEPTION 'Removing a provisional credit left its role behind or allowed it to reappear: %', v_result;
  END IF;
END;
$$;

DO $$
DECLARE
  v_media_id bigint := private.resolve_media('video_game', 991234600);
  v_project_id bigint;
  v_voice_actor_id bigint;
  v_result jsonb;
BEGIN
  INSERT INTO public.dubbing_projects (media_id, language) VALUES (v_media_id, 'fr-FR') RETURNING id INTO v_project_id;
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('Legacy', 'Performer') RETURNING id INTO v_voice_actor_id;
  INSERT INTO public.game_characters (media_id, name) VALUES (v_media_id, 'Legacy character');
  INSERT INTO public.work (dubbing_project_id, voice_actor_id, actor_id, performance)
  VALUES (v_project_id, v_voice_actor_id, 99, 'dialogues');

  v_result := public.apply_wikipedia_credits(991234600, 'video_game', 'fr-FR', 'fr', 123, 900,
    '[{"firstname":"Legacy","lastname":"Performer","source_character_name":"Legacy character",
      "source_role_name":"Legacy character","role_name":"Legacy character","role_reference":"99"}]');
  IF v_result->>'credits_added' <> '0' OR NOT EXISTS (
    SELECT 1 FROM public.wikipedia_credit_review
    WHERE content_id = 991234600 AND work_id IS NULL AND reason = 'existing_credit'
  ) THEN
    RAISE EXCEPTION 'A provisional game role duplicated a legacy credit identified by IGDB: %', v_result;
  END IF;
END;
$$;

ROLLBACK;
