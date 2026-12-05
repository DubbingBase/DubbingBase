CREATE INDEX wikipedia_credit_review_pending_idx ON public.wikipedia_credit_review (id)
  WHERE resolved_at IS NULL;

CREATE FUNCTION public.resolve_wikipedia_credit_review(
  p_admin_id uuid,
  p_review_id bigint,
  p_action text,
  p_role_id uuid,
  p_role_name text,
  p_voice_actor_id bigint,
  p_existing_work_id bigint,
  p_actor_id bigint
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_review public.wikipedia_credit_review%ROWTYPE;
  v_media public.media%ROWTYPE;
  v_media_id bigint;
  v_work public.work%ROWTYPE;
  v_role_id uuid := p_role_id;
  v_role_name text := NULLIF(btrim(p_role_name), '');
  v_voice_actor_id bigint := p_voice_actor_id;
  v_actor_id bigint;
  v_work_id bigint;
  v_request_id uuid := gen_random_uuid();
  v_firstname text;
  v_lastname text;
  v_voice_matches bigint[];
  v_role_field text;
  v_existing_voice_actor public.voice_actors%ROWTYPE;
BEGIN
  PERFORM private.assert_character_admin(p_admin_id);
  IF p_review_id IS NULL OR p_review_id <= 0
    OR p_action IS NULL OR p_action NOT IN ('publish', 'dismiss')
    OR (p_action = 'publish' AND (num_nonnulls(p_role_id, v_role_name) <> 1
      OR length(v_role_name) > 300 OR p_voice_actor_id <= 0 OR p_existing_work_id <= 0 OR p_actor_id <= 0
      OR (p_existing_work_id IS NOT NULL AND p_actor_id IS NOT NULL)))
    OR (p_action = 'dismiss' AND num_nonnulls(p_role_id, v_role_name, p_voice_actor_id, p_existing_work_id, p_actor_id) <> 0) THEN
    RAISE EXCEPTION 'Invalid Wikipedia credit review decision' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_review FROM public.wikipedia_credit_review WHERE id = p_review_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Wikipedia credit review not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'wikipedia-credit:' || v_review.content_type || ':' || v_review.content_id::text, 0));
  SELECT * INTO STRICT v_review FROM public.wikipedia_credit_review WHERE id = p_review_id FOR UPDATE;
  IF v_review.resolved_at IS NOT NULL THEN
    RAISE EXCEPTION 'This Wikipedia credit has already been reviewed' USING ERRCODE = 'PT409';
  END IF;

  IF p_action = 'dismiss' THEN
    UPDATE public.wikipedia_credit_review
    SET resolution = 'dismissed', resolved_at = clock_timestamp(), resolved_by = p_admin_id
    WHERE id = v_review.id;
    RETURN NULL;
  END IF;

  v_media_id := private.resolve_media(v_review.content_type, v_review.content_id);
  SELECT * INTO STRICT v_media FROM public.media WHERE id = v_media_id;
  IF v_media.kind NOT IN ('movie', 'tv', 'video_game') OR (v_media.kind = 'video_game' AND p_actor_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid media for Wikipedia credit review' USING ERRCODE = '22023';
  END IF;
  v_role_field := CASE v_media.kind
    WHEN 'movie' THEN 'movie_character_id' WHEN 'tv' THEN 'show_character_id' ELSE 'game_character_id' END;

  IF v_role_id IS NULL THEN
    CASE v_media.kind
      WHEN 'movie' THEN
        v_role_id := (public.api_create_movie_character(p_admin_id, v_request_id, v_media.content_id, v_role_name)->>'movie_character_id')::uuid;
      WHEN 'tv' THEN
        v_role_id := (public.api_create_show_character(p_admin_id, v_request_id, v_media.content_id, v_role_name)->>'show_character_id')::uuid;
      ELSE
        v_role_id := (public.api_create_game_character(p_admin_id, v_request_id, v_media.content_id, v_role_name, NULL)->>'game_character_id')::uuid;
    END CASE;
  END IF;
  CASE v_media.kind
    WHEN 'movie' THEN
      SELECT name INTO v_role_name FROM public.movie_characters WHERE id = v_role_id AND media_id = v_media.id;
    WHEN 'tv' THEN
      SELECT name INTO v_role_name FROM public.show_characters WHERE id = v_role_id AND media_id = v_media.id;
    ELSE
      SELECT name INTO v_role_name FROM public.game_characters WHERE id = v_role_id AND media_id = v_media.id;
  END CASE;
  IF v_role_name IS NULL THEN
    RAISE EXCEPTION 'Character role is not registered for this title' USING ERRCODE = '23503';
  END IF;

  IF p_existing_work_id IS NOT NULL THEN
    SELECT work.* INTO v_work
    FROM public.work JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
    WHERE work.id = p_existing_work_id AND project.media_id = v_media.id AND project.language = v_review.language
    FOR UPDATE OF work;
    IF NOT FOUND OR (v_voice_actor_id IS NOT NULL AND v_work.voice_actor_id IS DISTINCT FROM v_voice_actor_id)
      OR v_work.voice_actor_id IS NULL
      OR (num_nonnulls(v_work.movie_character_id, v_work.show_character_id, v_work.game_character_id) > 0
        AND v_role_id IS DISTINCT FROM COALESCE(v_work.movie_character_id, v_work.show_character_id, v_work.game_character_id)) THEN
      RAISE EXCEPTION 'The existing credit does not match this review' USING ERRCODE = 'PT409';
    END IF;
    IF v_voice_actor_id IS NULL THEN
      SELECT * INTO STRICT v_existing_voice_actor FROM public.voice_actors WHERE id = v_work.voice_actor_id;
      IF lower(v_existing_voice_actor.firstname) IS DISTINCT FROM lower(btrim(v_review.evidence->>'firstname'))
        OR lower(v_existing_voice_actor.lastname) IS DISTINCT FROM lower(btrim(v_review.evidence->>'lastname')) THEN
        RAISE EXCEPTION 'Choose the existing credit’s voice actor explicitly' USING ERRCODE = 'PT409';
      END IF;
    END IF;
    IF num_nonnulls(v_work.movie_character_id, v_work.show_character_id, v_work.game_character_id) = 0 THEN
      IF EXISTS (
        SELECT 1 FROM public.work AS linked
        WHERE linked.dubbing_project_id = v_work.dubbing_project_id
          AND linked.voice_actor_id = v_work.voice_actor_id
          AND v_role_id IN (linked.movie_character_id, linked.show_character_id, linked.game_character_id)
      ) THEN
        RAISE EXCEPTION 'A linked credit already exists for this role and voice actor' USING ERRCODE = 'PT409';
      END IF;
      PERFORM public.update_voice_actor_work_credit(p_admin_id, gen_random_uuid(), v_work.id,
        v_work.updated_at, jsonb_build_object(v_role_field, v_role_id,
          'character_name', COALESCE(NULLIF(btrim(v_work.character_name), ''), v_role_name))
          || CASE WHEN v_media.kind = 'video_game' THEN jsonb_build_object('actor_id', NULL) ELSE '{}'::jsonb END);
    END IF;
    v_work_id := v_work.id;
  ELSE
    IF v_voice_actor_id IS NULL THEN
      v_firstname := btrim(v_review.evidence->>'firstname');
      v_lastname := btrim(v_review.evidence->>'lastname');
      PERFORM pg_advisory_xact_lock(hashtextextended(lower(v_firstname) || E'\x1f' || lower(v_lastname), 0));
      SELECT array_agg(id) INTO v_voice_matches FROM public.voice_actors
      WHERE lower(firstname) = lower(v_firstname) AND lower(lastname) = lower(v_lastname);
      IF cardinality(v_voice_matches) > 1 THEN
        RAISE EXCEPTION 'Select the correct voice actor from the matching records' USING ERRCODE = 'PT409';
      END IF;
      v_voice_actor_id := v_voice_matches[1];
      IF v_voice_actor_id IS NULL THEN
        INSERT INTO public.voice_actors (firstname, lastname) VALUES (v_firstname, v_lastname)
        ON CONFLICT (firstname, lastname) DO NOTHING
        RETURNING id INTO v_voice_actor_id;
        IF v_voice_actor_id IS NULL THEN
          SELECT id INTO STRICT v_voice_actor_id FROM public.voice_actors
          WHERE firstname = v_firstname AND lastname = v_lastname;
        END IF;
      END IF;
    END IF;
    v_actor_id := CASE WHEN v_media.kind <> 'video_game'
      THEN COALESCE(p_actor_id, (v_review.evidence->>'actor_id')::bigint) END;

    -- Reuse a linked credit even when the editor chose a different or blank cast person.
    SELECT work.id INTO v_work_id
    FROM public.work JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
    WHERE project.media_id = v_media.id AND project.language = v_review.language
      AND work.voice_actor_id = v_voice_actor_id
      AND v_role_id IN (work.movie_character_id, work.show_character_id, work.game_character_id)
    ORDER BY work.id LIMIT 1;
    IF v_work_id IS NULL THEN
      IF v_review.reason = 'existing_credit' OR EXISTS (
        SELECT 1 FROM public.work JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
        WHERE project.media_id = v_media.id AND project.language = v_review.language
          AND work.voice_actor_id = v_voice_actor_id
          AND num_nonnulls(work.movie_character_id, work.show_character_id, work.game_character_id) = 0
          AND ((v_actor_id IS NOT NULL AND work.actor_id = v_actor_id)
            OR work.actor_id::text IN (v_review.evidence->>'role_reference', v_review.evidence->>'legacy_actor_id')
            OR lower(btrim(work.character_name)) IN (lower(v_role_name), lower(btrim(v_review.evidence->>'source_character_name')))
            OR lower(btrim(work.performance)) IN (lower(v_role_name), lower(btrim(v_review.evidence->>'source_character_name'))))
      ) THEN
        RAISE EXCEPTION 'Select the existing credit to link it instead of creating a duplicate' USING ERRCODE = 'PT409';
      END IF;
      SELECT linked.work_id INTO STRICT v_work_id
      FROM public.create_voice_actor_work_link(
        p_admin_id, gen_random_uuid(), v_voice_actor_id, v_media.content_id,
        v_media.kind, v_review.language, v_actor_id,
        CASE WHEN v_media.kind = 'video_game' THEN v_role_id END,
        CASE WHEN v_media.kind = 'movie' THEN v_role_id END,
        v_role_name, 'dialogues',
        CASE WHEN v_media.kind = 'tv' THEN v_role_id END
      ) AS linked;
    END IF;
  END IF;

  UPDATE public.wikipedia_credit_review
  SET resolution = 'published', resolved_at = clock_timestamp(), resolved_by = p_admin_id, work_id = v_work_id
  WHERE id = v_review.id;
  RETURN v_work_id;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_wikipedia_credit_review(uuid, bigint, text, uuid, text, bigint, bigint, bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_wikipedia_credit_review(uuid, bigint, text, uuid, text, bigint, bigint, bigint)
  TO service_role;
