-- One candidate rule for the catalog scan and the lookup from a single profile.
CREATE OR REPLACE FUNCTION private.voice_actor_duplicate_links(p_actor_id bigint)
RETURNS TABLE (actor_id bigint, candidate_id bigint, name_match text)
LANGUAGE sql STABLE SET search_path TO ''
AS $$
  WITH seeds AS NOT MATERIALIZED (
    SELECT id, duplicate_first_name_tokens, duplicate_last_name_tokens, tmdb_id, wikidata_id
    FROM public.voice_actors
    WHERE p_actor_id IS NULL OR id = p_actor_id
  ), named AS (
    SELECT seed.id AS actor_id, candidate.id AS candidate_id,
      CASE WHEN seed.duplicate_first_name_tokens = candidate.duplicate_first_name_tokens
        AND seed.duplicate_last_name_tokens = candidate.duplicate_last_name_tokens
        THEN 'same_normalized_name' ELSE 'overlapping_name'
      END AS name_match
    FROM seeds AS seed
    JOIN LATERAL (
      SELECT id, duplicate_first_name_tokens, duplicate_last_name_tokens
      FROM public.voice_actors AS possible
      WHERE possible.duplicate_first_name_tokens && seed.duplicate_first_name_tokens
        AND possible.duplicate_last_name_tokens && seed.duplicate_last_name_tokens
        AND (
          (seed.duplicate_first_name_tokens <@ possible.duplicate_first_name_tokens
            AND seed.duplicate_last_name_tokens <@ possible.duplicate_last_name_tokens)
          OR (possible.duplicate_first_name_tokens <@ seed.duplicate_first_name_tokens
            AND possible.duplicate_last_name_tokens <@ seed.duplicate_last_name_tokens)
        )
      -- Keep the indexed name lookup separate from the pair's ID ordering.
      OFFSET 0
    ) AS candidate ON candidate.id <> seed.id AND (p_actor_id IS NOT NULL OR seed.id < candidate.id)
  ), matches AS (
    SELECT named.actor_id, named.candidate_id FROM named
    UNION
    SELECT seed.id, candidate.id FROM seeds AS seed
    JOIN public.voice_actors AS candidate ON candidate.tmdb_id = seed.tmdb_id
    WHERE candidate.id <> seed.id AND (p_actor_id IS NOT NULL OR seed.id < candidate.id)
    UNION
    SELECT seed.id, candidate.id FROM seeds AS seed
    JOIN public.voice_actors AS candidate ON candidate.wikidata_id = seed.wikidata_id
    WHERE seed.wikidata_id <> '' AND candidate.id <> seed.id
      AND (p_actor_id IS NOT NULL OR seed.id < candidate.id)
  )
  SELECT matches.actor_id, matches.candidate_id, named.name_match
  FROM matches
  JOIN public.voice_actors AS actor ON actor.id = matches.actor_id
  JOIN public.voice_actors AS candidate ON candidate.id = matches.candidate_id
  LEFT JOIN named USING (actor_id, candidate_id)
  WHERE (actor.date_of_birth IS NULL OR candidate.date_of_birth IS NULL
      OR actor.date_of_birth = candidate.date_of_birth)
    AND (actor.tmdb_id IS NULL OR candidate.tmdb_id IS NULL OR actor.tmdb_id = candidate.tmdb_id)
    AND (NULLIF(actor.wikidata_id, '') IS NULL OR NULLIF(candidate.wikidata_id, '') IS NULL
      OR actor.wikidata_id = candidate.wikidata_id);
$$;

REVOKE ALL ON FUNCTION private.voice_actor_duplicate_links(bigint)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.find_duplicate_voice_actors_rpc()
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $$
WITH RECURSIVE duplicate_pairs AS (
  SELECT actor_id AS id1, candidate_id AS id2
  FROM private.voice_actor_duplicate_links(NULL)
),
edges AS (
  SELECT id1 AS actor_id, id2 AS neighbor_id FROM duplicate_pairs
  UNION ALL
  SELECT id2 AS actor_id, id1 AS neighbor_id FROM duplicate_pairs
),
vertices AS (
  SELECT id1 AS actor_id FROM duplicate_pairs
  UNION
  SELECT id2 AS actor_id FROM duplicate_pairs
),
reachability(component_id, actor_id) AS (
  SELECT actor_id, actor_id FROM vertices
  UNION
  SELECT r.component_id, e.neighbor_id
  FROM reachability r
  JOIN edges e ON e.actor_id = r.actor_id
),
components AS (
  SELECT actor_id, min(component_id) AS component_id
  FROM reachability
  GROUP BY actor_id
),
grouped AS (
  SELECT component_id, array_agg(actor_id ORDER BY actor_id) AS actor_ids,
    count(DISTINCT actor.date_of_birth) > 1
      OR count(DISTINCT actor.tmdb_id) > 1
      OR count(DISTINCT NULLIF(actor.wikidata_id, '')) > 1 AS has_identity_conflict
  FROM components
  JOIN public.voice_actors AS actor ON actor.id = components.actor_id
  GROUP BY component_id
),
review_groups AS (
  SELECT actor_ids FROM grouped WHERE NOT has_identity_conflict
  UNION ALL
  -- Incomplete profiles can link otherwise distinct people. Show eligible direct
  -- pairs when a connected component has contradictory identity evidence.
  SELECT ARRAY[pair.id1, pair.id2]
  FROM duplicate_pairs AS pair
  JOIN components ON components.actor_id = pair.id1
  JOIN grouped USING (component_id)
  WHERE grouped.has_identity_conflict
)
SELECT COALESCE(
  json_agg(
    json_build_object(
      'actors', (
        SELECT json_agg(
          json_build_object(
            'id', v.id,
            'firstname', v.firstname,
            'lastname', v.lastname,
            'bio', v.bio,
            'nationality', v.nationality,
            'date_of_birth', v.date_of_birth,
            'tmdb_id', v.tmdb_id,
            'wikidata_id', v.wikidata_id,
            'profile_picture', v.profile_picture
          )
          ORDER BY v.id
        )
        FROM public.voice_actors v
        WHERE v.id = ANY (g.actor_ids)
      )
    )
    ORDER BY g.actor_ids
  ),
  '[]'::json
)
FROM review_groups g;
$$;

CREATE OR REPLACE FUNCTION public.find_voice_actor_duplicate_candidates(p_id bigint, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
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

  WITH evidence AS (
    SELECT actor.id, actor.firstname, actor.lastname, actor.tmdb_id, actor.wikidata_id, actor.date_of_birth,
      link.name_match,
      actor.tmdb_id = v_actor.tmdb_id AS same_tmdb,
      NULLIF(actor.wikidata_id, '') = NULLIF(v_actor.wikidata_id, '') AS same_wikidata,
      actor.date_of_birth = v_actor.date_of_birth AS same_birth_date
    FROM private.voice_actor_duplicate_links(p_id) AS link
    JOIN public.voice_actors AS actor ON actor.id = link.candidate_id
  ), limited AS (
    SELECT *,
      (same_tmdb IS TRUE)::integer + (same_wikidata IS TRUE)::integer AS shared_ids
    FROM evidence
    ORDER BY shared_ids DESC, (same_birth_date IS TRUE) DESC, id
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
    'conflicts', '[]'::jsonb
  ) ORDER BY shared_ids DESC, (same_birth_date IS TRUE) DESC, id), '[]'::jsonb)
  INTO v_candidates FROM limited;

  RETURN jsonb_build_object('actorId', p_id, 'candidates', v_candidates - p_limit,
    'truncated', jsonb_array_length(v_candidates) > p_limit);
END;
$$;
