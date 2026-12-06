BEGIN;

DO $$
DECLARE
  v_movie_id bigint := 991234560;
  v_batch jsonb := '[
    {"firstname":"Mélissa","lastname":"Berard","actor_id":17,"role_reference":"42","role_name":"Hannah"},
    {"firstname":"Jean-Philippe","lastname":"Puymartin","source_character_name":"Curtis Markson, interprétant Digger Rockwell"}
  ]';
  v_result jsonb;
  v_media_id bigint;
  v_role_id uuid;
BEGIN
  IF has_function_privilege('authenticated', 'public.apply_wikipedia_credits(bigint,text,text,text,bigint,bigint,jsonb)', 'EXECUTE')
    OR has_table_privilege('anon', 'public.wikipedia_credit_review', 'SELECT')
    OR has_table_privilege('authenticated', 'public.wikipedia_credit_review', 'SELECT') THEN
    RAISE EXCEPTION 'A public role can access the Wikipedia import';
  END IF;

  v_result := public.apply_wikipedia_credits(v_movie_id, 'movie', 'fr-FR', 'fr', 123, 900, v_batch);
  IF v_result->>'credits_added' <> '1' OR v_result->>'credits_pending' <> '1' THEN
    RAISE EXCEPTION 'Unexpected import result: %', v_result;
  END IF;

  v_media_id := private.find_media_id('movie', v_movie_id);
  SELECT id INTO STRICT v_role_id FROM public.movie_characters
  WHERE media_id = v_media_id AND tmdb_cast_id = 42 AND name = 'Hannah' AND character_id IS NULL;

  IF NOT EXISTS (
    SELECT 1 FROM public.work JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
    WHERE project.media_id = v_media_id AND work.movie_character_id = v_role_id
      AND public.character_name(work) = 'Hannah' AND work.character_label_id IS NULL AND work.performance = 'dialogues' AND work.actor_id = 17
  ) THEN
    RAISE EXCEPTION 'The imported credit did not expose its linked role and legacy label';
  END IF;

  v_result := public.apply_wikipedia_credits(v_movie_id, 'movie', 'fr-FR', 'fr', 123, 900, v_batch);
  IF v_result->>'credits_added' <> '0' OR v_result->>'credits_overlapped' <> '1'
    OR (SELECT count(*) FROM public.wikipedia_credit_review WHERE content_type = 'movie' AND content_id = v_movie_id
      AND revision_id = 900 AND evidence->>'source_character_name' LIKE 'Curtis Markson,%') <> 1 THEN
    RAISE EXCEPTION 'An import retry created a duplicate or lost source evidence: %', v_result;
  END IF;

  v_result := public.apply_extracted_credits(v_movie_id, 'movie', 'fr-FR',
    '[{"firstname":"Mélissa","lastname":"Berard","actor_id":17,"performance":"Hannah"}]');
  IF v_result->>'credits_added' <> '0' OR v_result->>'credits_overlapped' <> '1' THEN
    RAISE EXCEPTION 'A previous website release duplicated a linked credit: %', v_result;
  END IF;

  v_result := public.apply_wikipedia_credits(v_movie_id, 'movie', 'fr-CA', 'fr', 123, 900, v_batch);
  IF v_result->>'credits_added' <> '1'
    OR (SELECT count(*) FROM public.movie_characters WHERE media_id = v_media_id AND tmdb_cast_id = 42) <> 1 THEN
    RAISE EXCEPTION 'A second dubbing region did not reuse the role: %', v_result;
  END IF;

  v_result := public.apply_wikipedia_credits(991234565, 'movie', 'fr-FR', 'fr', 123, 900,
    jsonb_build_array(v_batch->1));
  IF v_result->>'credits_pending' <> '1' OR private.find_media_id('movie', 991234565) IS NOT NULL THEN
    RAISE EXCEPTION 'A pending-only import created a public title: %', v_result;
  END IF;

  PERFORM public.apply_extracted_credits(991234564, 'movie', 'fr-FR',
    '[{"firstname":"Mélissa","lastname":"Berard","actor_id":17,"performance":"Hannah"}]');
  v_result := public.apply_wikipedia_credits(991234564, 'movie', 'fr-FR', 'fr', 123, 900, v_batch);
  IF v_result->>'credits_added' <> '0' OR v_result->>'credits_pending' <> '2' THEN
    RAISE EXCEPTION 'A new website release duplicated an existing unlinked credit: %', v_result;
  END IF;

  PERFORM public.apply_wikipedia_credits(991234561, 'tv', 'fr-FR', 'fr', 123, 900,
    '[{"firstname":"Local","lastname":"Fixture","actor_id":11,"role_reference":"507f1f77bcf86cd799439011","role_name":"Show role"}]');
  PERFORM public.apply_wikipedia_credits(991234562, 'video_game', 'fr-FR', 'fr', 123, 900,
    '[{"firstname":"Local","lastname":"Fixture","role_reference":"47","role_name":"Game role"}]');
  IF NOT EXISTS (
    SELECT 1 FROM public.work JOIN public.show_characters AS role ON role.id = work.show_character_id
    WHERE role.media_id = private.find_media_id('tv', 991234561) AND role.tmdb_credit_id = '507f1f77bcf86cd799439011'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.work JOIN public.game_characters AS role ON role.id = work.game_character_id
    WHERE role.media_id = private.find_media_id('video_game', 991234562) AND role.igdb_character_id = 47
      AND work.actor_id IS NULL
  ) THEN
    RAISE EXCEPTION 'A show or game credit was imported without its role';
  END IF;
END;
$$;

-- Force a failure at the final write after role insertion. The RPC must leave neither row.
ALTER TABLE public.work ADD CONSTRAINT wikipedia_test_reject_fixture CHECK (actor_id <> 19);

DO $$
BEGIN
  BEGIN
    PERFORM public.apply_wikipedia_credits(991234563, 'movie', 'fr-FR', 'fr', 123, 900,
      '[{"firstname":"Rolled","lastname":"Back","actor_id":19,"role_reference":"49","role_name":"Rollback role"}]');
    RAISE EXCEPTION 'Expected the credit insert to fail';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  IF private.find_media_id('movie', 991234563) IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.voice_actors WHERE firstname = 'Rolled' AND lastname = 'Back') THEN
    RAISE EXCEPTION 'A failed credit write left partial import data';
  END IF;
END;
$$;

ROLLBACK;
