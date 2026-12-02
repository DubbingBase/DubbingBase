CREATE TABLE private.voice_actor_merge_requests (
  user_id uuid NOT NULL,
  request_id uuid NOT NULL,
  fingerprint text NOT NULL,
  audit_id uuid NOT NULL UNIQUE,
  reason text NOT NULL,
  receipt jsonb NOT NULL,
  PRIMARY KEY (user_id, request_id)
);

CREATE TABLE private.voice_actor_merge_aliases (
  duplicate_id bigint PRIMARY KEY,
  survivor_id bigint NOT NULL
);

CREATE INDEX voice_actor_merge_aliases_survivor_idx
  ON private.voice_actor_merge_aliases (survivor_id);

REVOKE ALL ON private.voice_actor_merge_requests, private.voice_actor_merge_aliases
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.preview_voice_actor_merge(p_keep_id bigint, p_other_ids bigint[])
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE
  v_ids bigint[];
  v_profiles jsonb;
  v_fields jsonb;
  v_effects jsonb;
  v_snapshot jsonb;
  v_blockers text[] := ARRAY[]::text[];
BEGIN
  IF p_keep_id IS NULL OR p_keep_id <= 0
    OR COALESCE(cardinality(p_other_ids), 0) NOT BETWEEN 1 AND 19
    OR EXISTS (SELECT 1 FROM unnest(p_other_ids) AS id WHERE id IS NULL OR id <= 0 OR id = p_keep_id)
    OR cardinality(p_other_ids) <> (SELECT count(DISTINCT id) FROM unnest(p_other_ids) AS id) THEN
    RAISE EXCEPTION 'Choose a survivor and one to nineteen distinct duplicates' USING ERRCODE = '22023';
  END IF;
  v_ids := array_append(p_other_ids, p_keep_id);

  SELECT jsonb_agg(jsonb_build_object('id', actor.id, 'firstname', actor.firstname,
    'lastname', actor.lastname) ORDER BY actor.id) INTO v_profiles
  FROM public.voice_actors AS actor WHERE actor.id = ANY(v_ids);
  IF COALESCE(jsonb_array_length(v_profiles), 0) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'One or more voice actors were not found' USING ERRCODE = 'P0002';
  END IF;

  WITH options AS (
    SELECT actor.id, field.name, field.value
    FROM public.voice_actors AS actor
    LEFT JOIN public.images AS image
      ON image.bucket = 'voice_actor_profile_pictures' AND image.path = actor.profile_picture
    CROSS JOIN LATERAL jsonb_each(jsonb_build_object(
      'firstname', actor.firstname,
      'lastname', actor.lastname,
      'bio', CASE WHEN NULLIF(btrim(actor.bio), '') IS NOT NULL THEN actor.bio END,
      'nationality', CASE WHEN NULLIF(btrim(actor.nationality), '') IS NOT NULL THEN actor.nationality END,
      'date_of_birth', actor.date_of_birth,
      'tmdb_id', actor.tmdb_id,
      'wikidata_id', CASE WHEN NULLIF(btrim(actor.wikidata_id), '') IS NOT NULL THEN actor.wikidata_id END,
      'awards', CASE WHEN NULLIF(btrim(actor.awards), '') IS NOT NULL THEN actor.awards END,
      'years_active', CASE WHEN NULLIF(btrim(actor.years_active), '') IS NOT NULL THEN actor.years_active END,
      'social_media_links', CASE WHEN actor.social_media_links::jsonb IN ('{}', '[]') THEN NULL ELSE actor.social_media_links END,
      'profile_picture', CASE WHEN NULLIF(btrim(actor.profile_picture), '') IS NOT NULL THEN
        jsonb_build_object('path', actor.profile_picture, 'credit', CASE WHEN image.path IS NOT NULL THEN
          jsonb_build_object('author', image.author, 'sourceUrl', image.source_url, 'license', image.license)
        END)
      END
    )) AS field(name, value)
    WHERE actor.id = ANY(v_ids) AND field.value <> 'null'::jsonb
  ), fields AS (
    SELECT name, count(DISTINCT value) > 1 AS conflict,
      jsonb_agg(jsonb_build_object('actorId', id, 'value', value)
        ORDER BY (id = p_keep_id) DESC, id) AS choices
    FROM options GROUP BY name
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('field', name, 'conflict', conflict,
    'options', choices) ORDER BY name), '[]'::jsonb) INTO v_fields
  FROM fields;

  WITH mapping AS MATERIALIZED (
    SELECT * FROM private.voice_actor_merge_credits(p_keep_id, p_other_ids)
  )
  SELECT jsonb_build_object(
    'creditsToMove', (SELECT count(*) FROM public.work AS work
      WHERE work.voice_actor_id = ANY(p_other_ids)
        AND NOT EXISTS (SELECT 1 FROM mapping WHERE mapping.id = work.id)),
    'creditsToConsolidate', (SELECT count(*) FROM mapping),
    'creditConflicts', (SELECT count(*) FROM mapping WHERE metadata_conflict)
  ) INTO v_effects;

  IF (v_effects ->> 'creditConflicts')::integer > 0 THEN
    v_blockers := array_append(v_blockers, 'credit_metadata_conflict');
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_voice_actor_links WHERE voice_actor_id = ANY(p_other_ids)) THEN
    v_blockers := array_append(v_blockers, 'profile_claim_transfer');
  END IF;
  -- Contradictory identity evidence must be corrected before applying a merge.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_fields) AS field
    WHERE field ->> 'field' IN ('tmdb_id', 'wikidata_id') AND (field ->> 'conflict')::boolean
  ) THEN
    v_blockers := array_append(v_blockers, 'external_id_conflict');
  END IF;

  -- Include the affected relationship rows in the fingerprint, even when counts stay the same.
  SELECT jsonb_build_object(
    'profiles', (SELECT jsonb_agg(to_jsonb(actor) ORDER BY actor.id)
      FROM public.voice_actors AS actor WHERE actor.id = ANY(v_ids)),
    'credits', (SELECT jsonb_agg(to_jsonb(work) ORDER BY work.id)
      FROM public.work AS work WHERE work.voice_actor_id = ANY(v_ids)),
    'votes', (SELECT jsonb_agg(to_jsonb(vote) ORDER BY vote.id) FROM public.votes AS vote
      JOIN public.work AS work ON work.id = vote.work_id WHERE work.voice_actor_id = ANY(v_ids)),
    'claims', (SELECT jsonb_agg(to_jsonb(link) ORDER BY link.id)
      FROM public.user_voice_actor_links AS link WHERE link.voice_actor_id = ANY(v_ids)),
    'subscriptions', (SELECT jsonb_agg(to_jsonb(subscription) ORDER BY user_id, voice_actor_id)
      FROM public.voice_actor_subscriptions AS subscription WHERE voice_actor_id = ANY(v_ids)),
    'crew', (SELECT jsonb_agg(to_jsonb(crew) ORDER BY crew.id)
      FROM public.dubbing_project_crew AS crew WHERE person_id = ANY(v_ids))
  ) INTO v_snapshot;

  RETURN jsonb_build_object(
    'keepId', p_keep_id, 'actors', v_profiles, 'fields', v_fields,
    'effects', v_effects, 'blockers', to_jsonb(v_blockers),
    'previewToken', encode(sha256(convert_to(jsonb_build_array(
      p_keep_id, v_fields, v_effects, v_blockers, v_snapshot
    )::text, 'UTF8')), 'hex')
  );
END;
$$;

CREATE FUNCTION public.apply_voice_actor_merge(
  p_user_id uuid, p_request_id uuid, p_keep_id bigint, p_other_ids bigint[],
  p_preview_token text, p_field_sources jsonb, p_reason text, p_origin text DEFAULT 'website'
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE
  v_ids bigint[] := array_append(p_other_ids, p_keep_id);
  v_fingerprint text;
  v_previous private.voice_actor_merge_requests%ROWTYPE;
  v_preview jsonb;
  v_field jsonb;
  v_field_name text;
  v_source jsonb;
  v_choice jsonb;
  v_updates jsonb := '{"bio":null,"nationality":null,"date_of_birth":null,"tmdb_id":null,"wikidata_id":null,"awards":null,"years_active":null,"social_media_links":null,"profile_picture":null}'::jsonb;
  v_selected_sources jsonb := '{}'::jsonb;
  v_credit_map jsonb;
  v_audit_id uuid;
  v_receipt jsonb;
BEGIN
  IF p_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM auth.users WHERE id = p_user_id AND raw_app_meta_data ->> 'role' = 'admin'
      AND (banned_until IS NULL OR banned_until <= now())
  ) THEN
    RAISE EXCEPTION 'An active administrator is required' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_preview_token IS NULL
    OR p_preview_token !~ '^[0-9a-f]{64}$'
    OR jsonb_typeof(p_field_sources) IS DISTINCT FROM 'object'
    OR p_origin IS NULL OR p_origin NOT IN ('api', 'website')
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Invalid merge request' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := encode(sha256(convert_to(jsonb_build_array(p_keep_id,
    ARRAY(SELECT id FROM unnest(p_other_ids) AS id ORDER BY id),
    p_preview_token, p_field_sources, btrim(p_reason))::text, 'UTF8')), 'hex');
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'voice-actor-merge:' || p_user_id::text || ':' || p_request_id::text, 0
  ));
  SELECT * INTO v_previous FROM private.voice_actor_merge_requests
  WHERE user_id = p_user_id AND request_id = p_request_id;
  IF FOUND THEN
    IF v_previous.fingerprint <> v_fingerprint THEN
      RAISE EXCEPTION 'The idempotency key was already used for a different merge' USING ERRCODE = 'PT423';
    END IF;
    RETURN v_previous.receipt || jsonb_build_object('replayed', true);
  END IF;

  -- Lock parents first, followed by mutable rows included in the preview.
  PERFORM 1 FROM public.voice_actors WHERE id = ANY(v_ids) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.work WHERE voice_actor_id = ANY(v_ids) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.votes AS vote JOIN public.work AS work ON work.id = vote.work_id
    WHERE work.voice_actor_id = ANY(v_ids) ORDER BY vote.id FOR UPDATE OF vote;
  PERFORM 1 FROM public.user_voice_actor_links WHERE voice_actor_id = ANY(v_ids) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.voice_actor_subscriptions WHERE voice_actor_id = ANY(v_ids)
    ORDER BY user_id, voice_actor_id FOR UPDATE;
  PERFORM 1 FROM public.dubbing_project_crew WHERE person_id = ANY(v_ids) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.images AS image JOIN public.voice_actors AS actor ON actor.profile_picture = image.path
    WHERE actor.id = ANY(v_ids) AND image.bucket = 'voice_actor_profile_pictures'
    ORDER BY image.path FOR SHARE OF image;

  BEGIN
    v_preview := public.preview_voice_actor_merge(p_keep_id, p_other_ids);
  EXCEPTION WHEN no_data_found THEN
    RAISE EXCEPTION 'A profile in the preview no longer exists' USING ERRCODE = 'PT412';
  END;
  IF v_preview ->> 'previewToken' <> p_preview_token THEN
    RAISE EXCEPTION 'The merge preview changed' USING ERRCODE = 'PT412';
  END IF;
  IF jsonb_array_length(v_preview -> 'blockers') > 0 THEN
    RAISE EXCEPTION 'The merge preview has blockers' USING ERRCODE = 'PT409';
  END IF;

  FOR v_field IN SELECT value FROM jsonb_array_elements(v_preview -> 'fields')
  LOOP
    v_field_name := v_field ->> 'field';
    IF (v_field ->> 'conflict')::boolean THEN
      v_source := p_field_sources -> v_field_name;
      SELECT option -> 'value' INTO v_choice
        FROM jsonb_array_elements(v_field -> 'options') AS option
        WHERE option -> 'actorId' = v_source;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Choose a source for %', v_field_name USING ERRCODE = 'PT422';
      END IF;
    ELSE
      v_choice := v_field -> 'options' -> 0 -> 'value';
      v_source := v_field -> 'options' -> 0 -> 'actorId';
    END IF;
    v_selected_sources := v_selected_sources || jsonb_build_object(v_field_name, v_source);
    IF v_field_name = 'profile_picture' THEN
      v_choice := v_choice -> 'path';
    END IF;
    v_updates := v_updates || jsonb_build_object(v_field_name, v_choice);
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_field_sources) AS supplied(name)
    WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_preview -> 'fields') AS field
      WHERE field ->> 'field' = supplied.name AND (field ->> 'conflict')::boolean)
  ) THEN
    RAISE EXCEPTION 'Field sources are only accepted for conflicts in the preview' USING ERRCODE = 'PT422';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'keeperId', keeper_id) ORDER BY id),
    '[]'::jsonb) INTO v_credit_map
  FROM private.voice_actor_merge_credits(p_keep_id, p_other_ids);

  v_receipt := private.merge_voice_actors(p_keep_id, p_other_ids, v_updates);

  -- Flatten older aliases when their survivor is merged again.
  UPDATE private.voice_actor_merge_aliases SET survivor_id = p_keep_id
  WHERE survivor_id = ANY(p_other_ids);
  INSERT INTO private.voice_actor_merge_aliases (duplicate_id, survivor_id)
    SELECT id, p_keep_id FROM unnest(p_other_ids) AS id;

  INSERT INTO public.audit_logs (user_id, entity_type, entity_id, action, new_value, metadata)
    VALUES (p_user_id, 'voice_actor', p_keep_id::text, 'merge_voice_actors',
      v_receipt || jsonb_build_object('fieldSources', v_selected_sources,
        'effects', v_preview -> 'effects', 'consolidatedCredits', v_credit_map),
      jsonb_build_object('origin', p_origin, 'source', 'apply_voice_actor_merge'))
    RETURNING id INTO v_audit_id;

  v_receipt := v_receipt || jsonb_build_object(
    'auditId', v_audit_id, 'effects', v_preview -> 'effects', 'replayed', false
  );
  INSERT INTO private.voice_actor_merge_requests (user_id, request_id, fingerprint, audit_id, reason, receipt)
    VALUES (p_user_id, p_request_id, v_fingerprint, v_audit_id, btrim(p_reason), v_receipt);
  RETURN v_receipt;
END;
$$;

CREATE FUNCTION public.find_voice_actor_merge_survivor(p_id bigint)
RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT alias.survivor_id
  FROM private.voice_actor_merge_aliases AS alias
  JOIN public.voice_actors AS survivor ON survivor.id = alias.survivor_id
  WHERE alias.duplicate_id = p_id
$$;

REVOKE ALL ON FUNCTION public.preview_voice_actor_merge(bigint, bigint[]),
  public.apply_voice_actor_merge(uuid, uuid, bigint, bigint[], text, jsonb, text, text),
  public.find_voice_actor_merge_survivor(bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preview_voice_actor_merge(bigint, bigint[]),
  public.apply_voice_actor_merge(uuid, uuid, bigint, bigint[], text, jsonb, text, text),
  public.find_voice_actor_merge_survivor(bigint)
  TO service_role;
