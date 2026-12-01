-- Run against isolated local Supabase after the TVDB character id migration.
-- The transaction leaves no fixtures behind.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

INSERT INTO auth.users (id, raw_app_meta_data) VALUES
  ('00000000-0000-0000-0000-000000563901', '{"role":"admin"}'::JSONB);
INSERT INTO public.voice_actors (id, firstname, lastname) VALUES (563901101, 'Tvdb', 'Actor');
INSERT INTO public.media (kind, content_id) VALUES ('movie', 563901001);

SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_admin UUID := '00000000-0000-0000-0000-000000563901';
  v_role JSONB;
  v_other JSONB;
  v_ref JSONB;
  v_saved RECORD;
BEGIN
  -- A role carries the TVDB character it stands for, and the API shape returns it.
  v_role := public.api_create_movie_character(
    v_admin, '5a000000-0000-4000-8000-000000563901', 563901001, 'Ratchet', 40, 7777);
  IF (v_role ->> 'tvdb_character_id')::BIGINT <> 7777 OR v_role ->> 'created' <> 'true' THEN
    RAISE EXCEPTION 'the TVDB character id was not stored: %', v_role;
  END IF;
  IF public.api_create_movie_character(
       v_admin, '5a000000-0000-4000-8000-000000563901', 563901001, 'Ratchet', 40, 7777)
     IS DISTINCT FROM v_role THEN
    RAISE EXCEPTION 'the retry did not replay';
  END IF;
  -- The same request id with another TVDB id is another request.
  BEGIN
    PERFORM public.api_create_movie_character(
      v_admin, '5a000000-0000-4000-8000-000000563901', 563901001, 'Ratchet', 40, 8888);
    RAISE EXCEPTION 'a request id was reused for another TVDB character';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- A role without one has none, and an invalid id is refused.
  v_other := public.api_create_movie_character(
    v_admin, '5a000000-0000-4000-8000-000000563902', 563901001, 'Clank', 41);
  IF v_other -> 'tvdb_character_id' <> 'null'::JSONB THEN
    RAISE EXCEPTION 'a role got a TVDB character it was not given: %', v_other;
  END IF;
  BEGIN
    PERFORM public.api_create_movie_character(
      v_admin, '5a000000-0000-4000-8000-000000563903', 563901001, 'Qwark', 42, 0);
    RAISE EXCEPTION 'an invalid TVDB character id was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  -- One TVDB character belongs to one role of the film.
  BEGIN
    PERFORM public.api_create_movie_character(
      v_admin, '5a000000-0000-4000-8000-000000563904', 563901001, 'Qwark', 42, 7777);
    RAISE EXCEPTION 'two roles got the same TVDB character';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- References: set, clear, validate.
  v_ref := public.api_update_movie_character_references(
    v_admin, '5a000000-0000-4000-8000-000000563905', (v_other ->> 'movie_character_id')::UUID,
    (v_other ->> 'updated_at')::TIMESTAMPTZ, '{"tvdb_character_id":9001}'::JSONB);
  IF (v_ref ->> 'tvdb_character_id')::BIGINT <> 9001 THEN
    RAISE EXCEPTION 'the reference was not set: %', v_ref;
  END IF;
  BEGIN
    PERFORM public.api_update_movie_character_references(
      v_admin, '5a000000-0000-4000-8000-000000563906', (v_other ->> 'movie_character_id')::UUID,
      (v_ref ->> 'updated_at')::TIMESTAMPTZ, '{"tvdb_character_id":7777}'::JSONB);
    RAISE EXCEPTION 'a TVDB character already used by another role was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.api_update_movie_character_references(
      v_admin, '5a000000-0000-4000-8000-000000563907', (v_other ->> 'movie_character_id')::UUID,
      (v_ref ->> 'updated_at')::TIMESTAMPTZ, '{"tvdb_character_id":"abc"}'::JSONB);
    RAISE EXCEPTION 'a malformed TVDB reference was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  v_ref := public.api_update_movie_character_references(
    v_admin, '5a000000-0000-4000-8000-000000563908', (v_other ->> 'movie_character_id')::UUID,
    (v_ref ->> 'updated_at')::TIMESTAMPTZ, '{"tvdb_character_id":null}'::JSONB);
  IF v_ref -> 'tvdb_character_id' <> 'null'::JSONB THEN
    RAISE EXCEPTION 'the reference was not cleared: %', v_ref;
  END IF;

  -- The editor save registers a draft role with its TVDB character.
  SELECT * INTO STRICT v_saved FROM public.save_dubbing_project_editor_with_movie_characters(
    v_admin, '5b000000-0000-4000-8000-000000563901', NULL, NULL,
    '{"content_id":563901001,"content_type":"movie","language":"fr-FR","studio_id":null,"status":"draft"}', '[]',
    jsonb_build_array(jsonb_build_object(
      'movie_character_id', '5c000000-0000-4000-8000-000000563901', 'character_name', 'Elaris', 'voice_actor_id', 563901101)),
    jsonb_build_object('5c000000-0000-4000-8000-000000563901',
      jsonb_build_object('name', 'Elaris', 'tmdb_cast_id', 43, 'tvdb_character_id', 5555)));
  IF NOT EXISTS (
    SELECT 1 FROM public.work AS work
    JOIN public.movie_characters AS role ON role.id = work.movie_character_id
    WHERE work.dubbing_project_id = v_saved.project_id AND role.tvdb_character_id = 5555
  ) THEN
    RAISE EXCEPTION 'the draft role did not keep its TVDB character';
  END IF;
  BEGIN
    PERFORM public.save_dubbing_project_editor_with_movie_characters(
      v_admin, '5b000000-0000-4000-8000-000000563902', NULL, NULL,
      '{"content_id":563901001,"content_type":"movie","language":"en-US","studio_id":null,"status":"draft"}', '[]',
      jsonb_build_array(jsonb_build_object(
        'movie_character_id', '5c000000-0000-4000-8000-000000563902', 'character_name', 'X', 'voice_actor_id', 563901101)),
      jsonb_build_object('5c000000-0000-4000-8000-000000563902',
        jsonb_build_object('name', 'X', 'tmdb_cast_id', null, 'tvdb_character_id', 'abc')));
    RAISE EXCEPTION 'a malformed TVDB draft was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$$;
ROLLBACK;
