-- Compute the credit mapping once and share it with merge previews.
CREATE FUNCTION private.voice_actor_merge_credits(p_keep_id bigint, p_other_ids bigint[])
RETURNS TABLE (id bigint, keeper_id bigint, metadata_conflict boolean)
LANGUAGE sql STABLE SET search_path TO ''
AS $$
  WITH credits AS (
    SELECT work.*, public.work_credit_role_key(
      game_character_id, movie_character_id, show_character_id, character_name
    ) AS role_key
    FROM public.work
    WHERE voice_actor_id = p_keep_id OR voice_actor_id = ANY(p_other_ids)
  ), groups AS (
    SELECT credits.*,
      first_value(credits.id) OVER roles AS keeper_id,
      bool_or(voice_actor_id = ANY(p_other_ids)) OVER roles AS includes_donor
    FROM credits
    WHERE role_key IS NOT NULL
    WINDOW roles AS (
      PARTITION BY dubbing_project_id, actor_id, role_key
      ORDER BY (voice_actor_id = p_keep_id) DESC, id
      ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
    )
  )
  SELECT member.id, member.keeper_id,
    ROW(member.performance, member.reviewed_status, member.status, member.note)
      IS DISTINCT FROM ROW(keeper.performance, keeper.reviewed_status, keeper.status, keeper.note)
      OR (
        COALESCE(member.game_character_id, member.movie_character_id, member.show_character_id) IS NOT NULL
        AND member.character_name IS DISTINCT FROM keeper.character_name
      )
  FROM groups AS member
  JOIN credits AS keeper ON keeper.id = member.keeper_id
  WHERE member.includes_donor AND member.id <> member.keeper_id;
$$;

REVOKE ALL ON FUNCTION private.voice_actor_merge_credits(bigint, bigint[])
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.merge_voice_actors(p_keep_id bigint, p_other_ids bigint[], p_updates jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_other_ids bigint[];
  v_missing_count integer;
  v_credit_map jsonb;
  v_bio public.voice_actors.bio%TYPE;
  v_nationality public.voice_actors.nationality%TYPE;
  v_date_of_birth public.voice_actors.date_of_birth%TYPE;
  v_tmdb_id public.voice_actors.tmdb_id%TYPE;
  v_wikidata_id public.voice_actors.wikidata_id%TYPE;
  v_awards public.voice_actors.awards%TYPE;
  v_years_active public.voice_actors.years_active%TYPE;
  v_social_media_links public.voice_actors.social_media_links%TYPE;
  v_profile_picture public.voice_actors.profile_picture%TYPE;
BEGIN
  v_other_ids := ARRAY(
    SELECT DISTINCT id
    FROM unnest(COALESCE(p_other_ids, ARRAY[]::bigint[])) AS ids(id)
    WHERE id <> p_keep_id
    ORDER BY id
  );

  IF cardinality(v_other_ids) IS NULL OR cardinality(v_other_ids) = 0 THEN
    RAISE EXCEPTION 'No duplicate IDs to merge';
  END IF;

  -- Lock all actors in ID order so concurrent merges cannot interleave.
  PERFORM 1
  FROM public.voice_actors
  WHERE id = p_keep_id OR id = ANY(v_other_ids)
  ORDER BY id
  FOR UPDATE;

  PERFORM 1 FROM public.voice_actors WHERE id = p_keep_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Keep profile % does not exist', p_keep_id;
  END IF;

  SELECT count(*) INTO v_missing_count
  FROM public.voice_actors
  WHERE id = ANY(v_other_ids);

  IF v_missing_count <> cardinality(v_other_ids) THEN
    RAISE EXCEPTION 'One or more duplicate profiles do not exist';
  END IF;

  IF p_updates ? 'firstname' AND COALESCE(trim(p_updates->>'firstname'), '') = '' THEN
    RAISE EXCEPTION 'Final firstname cannot be empty';
  END IF;
  IF p_updates ? 'lastname' AND COALESCE(trim(p_updates->>'lastname'), '') = '' THEN
    RAISE EXCEPTION 'Final lastname cannot be empty';
  END IF;

  SELECT
    (array_agg(bio ORDER BY id) FILTER (WHERE bio IS NOT NULL))[1],
    (array_agg(nationality ORDER BY id) FILTER (WHERE nationality IS NOT NULL))[1],
    (array_agg(date_of_birth ORDER BY id) FILTER (WHERE date_of_birth IS NOT NULL))[1],
    (array_agg(tmdb_id ORDER BY id) FILTER (WHERE tmdb_id IS NOT NULL))[1],
    (array_agg(wikidata_id ORDER BY id) FILTER (WHERE wikidata_id IS NOT NULL))[1],
    (array_agg(awards ORDER BY id) FILTER (WHERE awards IS NOT NULL))[1],
    (array_agg(years_active ORDER BY id) FILTER (WHERE years_active IS NOT NULL))[1],
    (array_agg(social_media_links ORDER BY id) FILTER (WHERE social_media_links IS NOT NULL))[1],
    (array_agg(profile_picture ORDER BY id) FILTER (WHERE profile_picture IS NOT NULL))[1]
  INTO
    v_bio,
    v_nationality,
    v_date_of_birth,
    v_tmdb_id,
    v_wikidata_id,
    v_awards,
    v_years_active,
    v_social_media_links,
    v_profile_picture
  FROM public.voice_actors
  WHERE id = ANY(v_other_ids);

  -- Collapse only known identical roles and retain each user's newest vote.
  PERFORM 1
  FROM public.work
  WHERE voice_actor_id = p_keep_id OR voice_actor_id = ANY(v_other_ids)
  ORDER BY id
  FOR UPDATE;

  PERFORM 1
  FROM public.votes AS vote
  JOIN public.work AS work_row ON work_row.id = vote.work_id
  WHERE work_row.voice_actor_id = p_keep_id OR work_row.voice_actor_id = ANY(v_other_ids)
  ORDER BY vote.id
  FOR UPDATE OF vote;

  SELECT COALESCE(jsonb_agg(to_jsonb(mapping)), '[]'::jsonb) INTO v_credit_map
  FROM private.voice_actor_merge_credits(p_keep_id, v_other_ids) AS mapping;

  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(v_credit_map) AS mapping(metadata_conflict boolean)
    WHERE mapping.metadata_conflict
  ) THEN
    RAISE EXCEPTION 'Duplicate credits have conflicting metadata' USING ERRCODE = 'PT409';
  END IF;

  -- Include the keeper in each vote group so the newest vote wins across all profiles.
  WITH mapping AS (
    SELECT * FROM jsonb_to_recordset(v_credit_map) AS credit(id bigint, keeper_id bigint)
  ), vote_targets AS (
    SELECT id, keeper_id FROM mapping
    UNION
    SELECT keeper_id, keeper_id FROM mapping
  ), ranked_votes AS (
    SELECT vote.id, row_number() OVER (
      PARTITION BY target.keeper_id, vote.user_id
      ORDER BY vote.created_at DESC NULLS LAST, vote.id DESC
    ) AS vote_rank
    FROM vote_targets AS target
    JOIN public.votes AS vote ON vote.work_id = target.id
  )
  DELETE FROM public.votes AS vote
  USING ranked_votes
  WHERE vote.id = ranked_votes.id AND ranked_votes.vote_rank > 1;

  UPDATE public.votes AS vote SET work_id = mapping.keeper_id
  FROM jsonb_to_recordset(v_credit_map) AS mapping(id bigint, keeper_id bigint)
  WHERE vote.work_id = mapping.id;

  DELETE FROM public.work AS duplicate
  USING jsonb_to_recordset(v_credit_map) AS mapping(id bigint)
  WHERE duplicate.id = mapping.id;

  UPDATE public.work
  SET voice_actor_id = p_keep_id
  WHERE voice_actor_id = ANY(v_other_ids);

  WITH ranked AS (
    SELECT id, row_number() OVER (
      PARTITION BY user_id ORDER BY (voice_actor_id = p_keep_id) DESC, created_at, id
    ) AS position
    FROM public.user_voice_actor_links
    WHERE voice_actor_id = p_keep_id OR voice_actor_id = ANY(v_other_ids)
  )
  DELETE FROM public.user_voice_actor_links AS link
  USING ranked
  WHERE link.id = ranked.id AND link.voice_actor_id = ANY(v_other_ids) AND ranked.position > 1;

  UPDATE public.user_voice_actor_links SET voice_actor_id = p_keep_id
  WHERE voice_actor_id = ANY(v_other_ids);

  WITH ranked AS (
    SELECT user_id, voice_actor_id, row_number() OVER (
      PARTITION BY user_id ORDER BY (voice_actor_id = p_keep_id) DESC, created_at, voice_actor_id
    ) AS position
    FROM public.voice_actor_subscriptions
    WHERE voice_actor_id = p_keep_id OR voice_actor_id = ANY(v_other_ids)
  )
  DELETE FROM public.voice_actor_subscriptions AS subscription
  USING ranked
  WHERE subscription.user_id = ranked.user_id AND subscription.voice_actor_id = ranked.voice_actor_id
    AND subscription.voice_actor_id = ANY(v_other_ids) AND ranked.position > 1;

  UPDATE public.voice_actor_subscriptions SET voice_actor_id = p_keep_id
  WHERE voice_actor_id = ANY(v_other_ids);

  WITH ranked AS (
    SELECT id, row_number() OVER (
      PARTITION BY dubbing_project_id, job_id ORDER BY (person_id = p_keep_id) DESC, id
    ) AS position
    FROM public.dubbing_project_crew
    WHERE person_id = p_keep_id OR person_id = ANY(v_other_ids)
  )
  DELETE FROM public.dubbing_project_crew AS crew
  USING ranked
  WHERE crew.id = ranked.id AND crew.person_id = ANY(v_other_ids) AND ranked.position > 1;

  UPDATE public.dubbing_project_crew SET person_id = p_keep_id
  WHERE person_id = ANY(v_other_ids);

  DELETE FROM public.voice_actors
  WHERE id = ANY(v_other_ids);

  UPDATE public.voice_actors
  SET
    firstname = CASE WHEN p_updates ? 'firstname' THEN trim(p_updates->>'firstname') ELSE firstname END,
    lastname = CASE WHEN p_updates ? 'lastname' THEN trim(p_updates->>'lastname') ELSE lastname END,
    bio = CASE WHEN p_updates ? 'bio' THEN NULLIF(p_updates->>'bio', '') ELSE COALESCE(bio, v_bio) END,
    nationality = CASE WHEN p_updates ? 'nationality' THEN NULLIF(p_updates->>'nationality', '') ELSE COALESCE(nationality, v_nationality) END,
    date_of_birth = CASE WHEN p_updates ? 'date_of_birth' THEN NULLIF(p_updates->>'date_of_birth', '')::date ELSE COALESCE(date_of_birth, v_date_of_birth) END,
    tmdb_id = CASE WHEN p_updates ? 'tmdb_id' THEN NULLIF(p_updates->>'tmdb_id', '')::bigint ELSE COALESCE(tmdb_id, v_tmdb_id) END,
    wikidata_id = CASE WHEN p_updates ? 'wikidata_id' THEN NULLIF(p_updates->>'wikidata_id', '') ELSE COALESCE(wikidata_id, v_wikidata_id) END,
    awards = CASE WHEN p_updates ? 'awards' THEN p_updates->>'awards' ELSE COALESCE(awards, v_awards) END,
    years_active = CASE WHEN p_updates ? 'years_active' THEN p_updates->>'years_active' ELSE COALESCE(years_active, v_years_active) END,
    social_media_links = CASE WHEN p_updates ? 'social_media_links'
      THEN NULLIF(p_updates->'social_media_links', 'null'::jsonb) ELSE COALESCE(social_media_links, v_social_media_links) END,
    profile_picture = CASE WHEN p_updates ? 'profile_picture' THEN p_updates->>'profile_picture' ELSE COALESCE(profile_picture, v_profile_picture) END,
    updated_at = now()
  WHERE id = p_keep_id;

  RETURN jsonb_build_object(
    'keepId', p_keep_id,
    'mergedIds', to_jsonb(v_other_ids),
    'mergedCount', cardinality(v_other_ids)
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.merge_voice_actors(bigint, bigint[], jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

-- Preserve the existing admin RPC signature while callers move to preview/apply.
CREATE OR REPLACE FUNCTION public.merge_voice_actor_duplicates_atomic(
  p_keep_id integer, p_other_ids integer[], p_updates jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT private.merge_voice_actors(p_keep_id, p_other_ids::bigint[], p_updates);
$$;
