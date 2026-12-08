-- Run in a disposable local database after the movie character credits migration.
-- The transaction leaves no fixtures behind.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

INSERT INTO auth.users (id, raw_app_meta_data) VALUES
  ('00000000-0000-0000-0000-00005636a403', '{"role":"admin"}'::JSONB);
INSERT INTO public.voice_actors (id, firstname, lastname) VALUES
  (563664001, 'Movie', 'Credit Actor'),
  (563664002, 'Movie', 'Credit Twin');
INSERT INTO public.media (kind, content_id) VALUES
  ('movie', 563664001), ('movie', 563664002), ('video_game', 563664003);

SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_admin UUID := '00000000-0000-0000-0000-00005636a403';
  v_role_a UUID;
  v_role_b UUID;
  v_other_movie_role UUID;
  v_work_id BIGINT;
  v_result JSONB;
  v_second JSONB;
  v_linked UUID;
BEGIN
  v_role_a := (public.api_create_movie_character(
    v_admin, '48000000-0000-4000-8000-00005636a401', 563664001, 'Ratchet', 40) ->> 'movie_character_id')::UUID;
  v_role_b := (public.api_create_movie_character(
    v_admin, '48000000-0000-4000-8000-00005636a402', 563664001, 'Clank', 41) ->> 'movie_character_id')::UUID;
  v_other_movie_role := (public.api_create_movie_character(
    v_admin, '48000000-0000-4000-8000-00005636a403', 563664002, 'Ratchet', 40) ->> 'movie_character_id')::UUID;

  -- A credit is created with its movie character.
  v_result := public.api_mutate_credits(v_admin, 'create', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'voice_actor_id', 563664001, 'content_id', 563664001, 'content_type', 'movie', 'language', 'fr-FR',
    'actor_person_id', 19506, 'movie_character_id', v_role_a, 'character_name', 'Ratchet',
    'performance', 'dialogues')));
  v_work_id := (v_result -> 0 ->> 'work_id')::BIGINT;
  IF (v_result -> 0 ->> 'created') <> 'true'
     OR (SELECT movie_character_id FROM public.work WHERE id = v_work_id) IS DISTINCT FROM v_role_a THEN
    RAISE EXCEPTION 'the credit was not linked at creation: %', v_result;
  END IF;

  -- The identity checks add credits of their own; they run in a sub-transaction that is rolled back.
  DECLARE
    v_role_c UUID;
    v_extra JSONB;
  BEGIN
    -- A credit is identified by its movie character: asking for the same role again finds the credit,
    -- whatever name it is asked under, and another role of the film with the same name is another credit.
    v_second := public.api_mutate_credits(v_admin, 'create', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'voice_actor_id', 563664001, 'content_id', 563664001, 'content_type', 'movie', 'language', 'fr-FR',
      'actor_person_id', 19506, 'movie_character_id', v_role_a, 'character_name', 'Ratchet (young)',
      'performance', 'dialogues')));
    IF (v_second -> 0 ->> 'created') <> 'false' OR (v_second -> 0 ->> 'work_id')::BIGINT <> v_work_id THEN
      RAISE EXCEPTION 'the credit of a role was created twice: %', v_second;
    END IF;
    v_second := public.api_mutate_credits(v_admin, 'create', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'voice_actor_id', 563664001, 'content_id', 563664001, 'content_type', 'movie', 'language', 'fr-FR',
      'actor_person_id', 19506, 'movie_character_id', v_role_b, 'character_name', 'Ratchet',
      'performance', 'dialogues')));
    IF (v_second -> 0 ->> 'created') <> 'true' OR (v_second -> 0 ->> 'work_id')::BIGINT = v_work_id THEN
      RAISE EXCEPTION 'two roles with the same name were merged into one credit: %', v_second;
    END IF;

    -- The duplicate guard follows the role: a second credit of the voice actor cannot take a role
    -- another of their credits already has.
    v_extra := public.api_mutate_credits(v_admin, 'create', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'voice_actor_id', 563664001, 'content_id', 563664001, 'content_type', 'movie', 'language', 'fr-FR',
      'actor_person_id', 19506, 'character_name', 'Ratchet bis', 'performance', 'dialogues')));
    BEGIN
      PERFORM public.api_mutate_credits(v_admin, 'update', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'work_id', (v_extra -> 0 ->> 'work_id')::BIGINT,
        'expected_updated_at', (SELECT updated_at FROM public.work WHERE id = (v_extra -> 0 ->> 'work_id')::BIGINT),
        'movie_character_id', v_role_a)));
      RAISE EXCEPTION 'a second credit of the same role and voice actor was accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    -- An unlinked credit of the same name is the credit being linked: creating a second one is refused.
    v_role_c := (public.api_create_movie_character(
      v_admin, '48000000-0000-4000-8000-00005636a404', 563664001, 'Qwark', 42) ->> 'movie_character_id')::UUID;
    PERFORM public.api_mutate_credits(v_admin, 'create', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'voice_actor_id', 563664001, 'content_id', 563664001, 'content_type', 'movie', 'language', 'fr-FR',
      'actor_person_id', 19508, 'character_name', 'Qwark', 'performance', 'dialogues')));
    BEGIN
      PERFORM public.api_mutate_credits(v_admin, 'create', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'voice_actor_id', 563664001, 'content_id', 563664001, 'content_type', 'movie', 'language', 'fr-FR',
        'actor_person_id', 19508, 'movie_character_id', v_role_c, 'character_name', 'Qwark',
        'performance', 'dialogues')));
      RAISE EXCEPTION 'a twin of an unlinked credit was added instead of linking it';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
    END;
    RAISE EXCEPTION 'identity checks done' USING ERRCODE = 'XX555';
  EXCEPTION WHEN SQLSTATE 'XX555' THEN NULL;
  END;

  -- A credit without a role is linked, moved and cleared with an update.
  v_result := public.api_mutate_credits(v_admin, 'create', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'voice_actor_id', 563664002, 'content_id', 563664001, 'content_type', 'movie', 'language', 'fr-FR',
    'actor_person_id', 19507, 'character_name', 'Clank', 'performance', 'dialogues')));
  v_work_id := (v_result -> 0 ->> 'work_id')::BIGINT;
  IF (SELECT movie_character_id FROM public.work WHERE id = v_work_id) IS NOT NULL THEN
    RAISE EXCEPTION 'a credit got a movie character it was not given';
  END IF;
  PERFORM public.api_mutate_credits(v_admin, 'update', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'work_id', v_work_id,
    'expected_updated_at', (SELECT updated_at FROM public.work WHERE id = v_work_id),
    'movie_character_id', v_role_b)));
  IF (SELECT movie_character_id FROM public.work WHERE id = v_work_id) IS DISTINCT FROM v_role_b THEN
    RAISE EXCEPTION 'the credit was not linked by an update';
  END IF;
  PERFORM public.api_mutate_credits(v_admin, 'update', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'work_id', v_work_id,
    'expected_updated_at', (SELECT updated_at FROM public.work WHERE id = v_work_id),
    'movie_character_id', NULL)));
  IF (SELECT movie_character_id FROM public.work WHERE id = v_work_id) IS NOT NULL THEN
    RAISE EXCEPTION 'the credit was not unlinked';
  END IF;

  -- Another movie's character, a game project and a game character together are refused.
  BEGIN
    PERFORM public.api_mutate_credits(v_admin, 'update', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'work_id', v_work_id,
      'expected_updated_at', (SELECT updated_at FROM public.work WHERE id = v_work_id),
      'movie_character_id', v_other_movie_role)));
    RAISE EXCEPTION 'linked a character of another movie';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.api_mutate_credits(v_admin, 'create', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'voice_actor_id', 563664001, 'content_id', 563664003, 'content_type', 'video_game', 'language', 'fr-FR',
      'movie_character_id', v_role_a, 'character_name', 'Ratchet', 'performance', 'dialogues')));
    RAISE EXCEPTION 'linked a movie character on a game';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- Merging two voice actors: their credits of the same movie character are duplicates, and the
  -- credit that stays keeps the movie character.
  PERFORM public.api_mutate_credits(v_admin, 'update', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'work_id', v_work_id,
    'expected_updated_at', (SELECT updated_at FROM public.work WHERE id = v_work_id),
    'character_name', 'Ratchet', 'actor_id', 19506, 'movie_character_id', v_role_a)));
  IF (SELECT count(*) FROM public.work WHERE dubbing_project_id =
        (SELECT dubbing_project_id FROM public.work WHERE id = v_work_id)
      AND actor_id = 19506 AND public.saved_credit_character_name(work) = 'Ratchet') <> 2 THEN
    RAISE EXCEPTION 'expected the same credit under two voice actors';
  END IF;
  PERFORM public.merge_voice_actor_duplicates_atomic(563664002, ARRAY[563664001], '{}'::JSONB);
  SELECT work.movie_character_id INTO v_linked FROM public.work AS work
  WHERE work.voice_actor_id = 563664002 AND public.saved_credit_character_name(work) = 'Ratchet';
  IF v_linked IS DISTINCT FROM v_role_a THEN
    RAISE EXCEPTION 'the merge lost the movie character link: %', v_linked;
  END IF;
  IF (SELECT count(*) FROM public.work WHERE public.saved_credit_character_name(work) = 'Ratchet' AND actor_id = 19506) <> 1 THEN
    RAISE EXCEPTION 'the duplicate credit was not merged';
  END IF;
END;
$$;

ROLLBACK;
