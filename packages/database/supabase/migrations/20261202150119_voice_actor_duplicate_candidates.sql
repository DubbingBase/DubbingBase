CREATE INDEX voice_actors_duplicate_tmdb_id_idx ON public.voice_actors (tmdb_id)
  WHERE tmdb_id IS NOT NULL;
CREATE INDEX voice_actors_duplicate_wikidata_id_idx ON public.voice_actors (wikidata_id)
  WHERE wikidata_id IS NOT NULL;

CREATE FUNCTION public.find_voice_actor_duplicate_candidates(p_id bigint, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO ''
AS $$
DECLARE
  v_actor public.voice_actors%ROWTYPE;
  v_candidates jsonb;
BEGIN
  IF p_id IS NULL OR p_id <= 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Invalid duplicate candidate lookup' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_actor FROM public.voice_actors WHERE id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Voice actor not found' USING ERRCODE = 'P0002';
  END IF;

  -- Each result has direct evidence against the requested actor. Never expand via other matches.
  WITH named AS MATERIALIZED (
    SELECT id FROM public.voice_actors
    WHERE duplicate_first_name_tokens && v_actor.duplicate_first_name_tokens
      AND duplicate_last_name_tokens && v_actor.duplicate_last_name_tokens
      AND (
        (duplicate_first_name_tokens <@ v_actor.duplicate_first_name_tokens
          AND duplicate_last_name_tokens <@ v_actor.duplicate_last_name_tokens)
        OR (v_actor.duplicate_first_name_tokens <@ duplicate_first_name_tokens
          AND v_actor.duplicate_last_name_tokens <@ duplicate_last_name_tokens)
      )
  ), candidate_ids AS (
    SELECT id FROM named
    UNION
    SELECT id FROM public.voice_actors WHERE tmdb_id = v_actor.tmdb_id
    UNION
    SELECT id FROM public.voice_actors
    WHERE v_actor.wikidata_id <> '' AND wikidata_id = v_actor.wikidata_id
  ), evidence AS (
    SELECT actor.id, actor.firstname, actor.lastname, actor.tmdb_id, actor.wikidata_id, actor.date_of_birth,
      CASE
        WHEN actor.duplicate_first_name_tokens = v_actor.duplicate_first_name_tokens
          AND actor.duplicate_last_name_tokens = v_actor.duplicate_last_name_tokens THEN 'same_normalized_name'
        WHEN named.id IS NOT NULL THEN 'overlapping_name'
      END AS name_match,
      actor.tmdb_id = v_actor.tmdb_id AS same_tmdb,
      NULLIF(actor.wikidata_id, '') = NULLIF(v_actor.wikidata_id, '') AS same_wikidata,
      actor.date_of_birth = v_actor.date_of_birth AS same_birth_date
    FROM candidate_ids
    JOIN public.voice_actors AS actor USING (id)
    LEFT JOIN named ON named.id = actor.id
    WHERE actor.id <> p_id
  ), limited AS (
    SELECT *,
      (same_tmdb IS TRUE)::integer + (same_wikidata IS TRUE)::integer AS shared_ids,
      (same_tmdb IS FALSE)::integer + (same_wikidata IS FALSE)::integer
        + (same_birth_date IS FALSE)::integer AS disagreements
    FROM evidence
    ORDER BY shared_ids DESC, disagreements, (same_birth_date IS TRUE) DESC, id
    LIMIT p_limit + 1
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id, 'firstname', firstname, 'lastname', lastname, 'tmdb_id', tmdb_id,
    'wikidata_id', wikidata_id, 'date_of_birth', date_of_birth,
    'matches', array_remove(ARRAY[
      name_match,
      CASE WHEN same_tmdb THEN 'tmdb_id' END,
      CASE WHEN same_wikidata THEN 'wikidata_id' END,
      CASE WHEN same_birth_date THEN 'date_of_birth' END
    ], NULL),
    'conflicts', array_remove(ARRAY[
      CASE WHEN same_tmdb IS FALSE THEN 'tmdb_id' END,
      CASE WHEN same_wikidata IS FALSE THEN 'wikidata_id' END,
      CASE WHEN same_birth_date IS FALSE THEN 'date_of_birth' END
    ], NULL)
  ) ORDER BY shared_ids DESC, disagreements, (same_birth_date IS TRUE) DESC, id), '[]'::jsonb)
  INTO v_candidates FROM limited;

  RETURN jsonb_build_object('actorId', p_id, 'candidates', v_candidates - p_limit,
    'truncated', jsonb_array_length(v_candidates) > p_limit);
END;
$$;

REVOKE ALL ON FUNCTION public.find_voice_actor_duplicate_candidates(bigint, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_voice_actor_duplicate_candidates(bigint, integer)
  TO service_role;
