BEGIN;

DO $$
DECLARE
  v_admin uuid := 'bdec115b-d393-484c-ab7f-c3b21ffed010';
  v_movie bigint := 991234576;
  v_podcast bigint := 991234577;
  v_voice_id bigint;
  v_work_id bigint;
  v_project_id bigint;
  v_alias_id bigint;
  v_api_result jsonb;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid = 'public.work'::regclass
      AND attname = 'character_name' AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'work.character_name still exists as a physical column';
  END IF;

  INSERT INTO auth.users (id, raw_app_meta_data) VALUES (v_admin, '{"role":"admin"}');
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('Cutover', 'Fixture') RETURNING id INTO v_voice_id;

  -- v1 and the internal editors still accept the legacy JSON keys.
  v_api_result := public.api_mutate_credits(v_admin, 'create', jsonb_build_array(jsonb_build_object(
    'voice_actor_id', v_voice_id, 'content_id', v_podcast, 'content_type', 'podcast',
    'language', 'fr-FR', 'character_name', 'Hôte (version locale)', 'performance', 'narration'
  )));
  v_work_id := (v_api_result->0->>'work_id')::bigint;
  SELECT dubbing_project_id, character_label_id INTO STRICT v_project_id, v_alias_id
  FROM public.work WHERE id = v_work_id;
  IF v_alias_id IS NULL OR (v_api_result->0->'after'->>'character_name') IS DISTINCT FROM 'Hôte (version locale)'
    OR (SELECT public.character_name(work) FROM public.work WHERE id = v_work_id)
      IS DISTINCT FROM 'Hôte (version locale)' THEN
    RAISE EXCEPTION 'A legacy API request did not save and return its exact label';
  END IF;

  v_api_result := public.api_mutate_credits(v_admin, 'update', jsonb_build_array(jsonb_build_object(
    'work_id', v_work_id, 'expected_updated_at', (SELECT updated_at FROM public.work WHERE id = v_work_id),
    'character_name', 'Hôte invité'
  )));
  IF (v_api_result->0->'after'->>'character_name') IS DISTINCT FROM 'Hôte invité' THEN
    RAISE EXCEPTION 'The API did not return the updated label';
  END IF;

  PERFORM public.apply_wikipedia_credits(v_movie, 'movie', 'fr-FR', 'fr', 123, 900,
    '[{"firstname":"Cutover","lastname":"Fixture","actor_id":42,"role_reference":"71","role_name":"Hannah"}]');
  IF NOT EXISTS (
    SELECT 1 FROM public.work AS work JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
    WHERE project.media_id = private.find_media_id('movie', v_movie) AND work.movie_character_id IS NOT NULL
      AND work.character_label_id IS NULL AND public.character_name(work) = 'Hannah'
  ) THEN
    RAISE EXCEPTION 'A new import copied a label or failed to resolve its linked role';
  END IF;

  BEGIN
    INSERT INTO public.work (dubbing_project_id, character_label_id)
    SELECT project.id, v_alias_id FROM public.dubbing_projects AS project
    WHERE project.media_id = private.find_media_id('movie', v_movie);
    RAISE EXCEPTION 'A credit accepted a label scoped to another title';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
END;
$$;

ROLLBACK;
