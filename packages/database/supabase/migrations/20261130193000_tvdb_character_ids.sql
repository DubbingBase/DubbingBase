-- TVDB character ids for movie and show roles, the way game roles carry an IGDB character id.
--
-- TVDB lists the characters of a film or a show with ids of its own. A role can carry the id of the TVDB
-- character it stands for (`tvdb_character_id`), set when the role is registered or later with the
-- references call, and read back with the role. Like `igdb_character_id` on game roles it is a reference
-- only: it never links anything, and one TVDB character belongs to at most one role of a title.
--
-- The creation functions take the id as a trailing optional argument and replace the previous signatures
-- (the editor save wrappers pass it from a draft's `tvdb_character_id`).
--
-- Rollback / recovery: before any id is stored, restore the previous definitions of the replaced functions,
-- DROP the new create overloads, then DROP the columns. Stored ids can be cleared with the references call.

ALTER TABLE public.movie_characters
  ADD COLUMN tvdb_character_id BIGINT CHECK (tvdb_character_id IS NULL OR tvdb_character_id > 0);
ALTER TABLE public.show_characters
  ADD COLUMN tvdb_character_id BIGINT CHECK (tvdb_character_id IS NULL OR tvdb_character_id > 0);

CREATE UNIQUE INDEX movie_characters_tvdb_character_idx
  ON public.movie_characters (media_id, tvdb_character_id)
  WHERE tvdb_character_id IS NOT NULL;
CREATE UNIQUE INDEX show_characters_tvdb_character_idx
  ON public.show_characters (media_id, tvdb_character_id)
  WHERE tvdb_character_id IS NOT NULL;

-- api_create_movie_character
CREATE OR REPLACE FUNCTION public.api_create_movie_character(p_actor_id uuid, p_request_id uuid, p_tmdb_movie_id bigint, p_name text, p_tmdb_cast_id bigint DEFAULT NULL, p_tvdb_character_id bigint DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_media_id BIGINT;
  v_fingerprint TEXT;
  v_audit public.audit_logs%ROWTYPE;
  v_role public.movie_characters%ROWTYPE;
BEGIN
  PERFORM pg_catalog.set_config('app.mutation_origin', 'api', TRUE);
  PERFORM private.assert_character_admin(p_actor_id);

  IF p_request_id IS NULL OR p_tmdb_movie_id IS NULL OR p_tmdb_movie_id <= 0
     OR p_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_name)) NOT BETWEEN 1 AND 300
     OR (p_tmdb_cast_id IS NOT NULL AND p_tmdb_cast_id <= 0)
     OR (p_tvdb_character_id IS NOT NULL AND p_tvdb_character_id <= 0) THEN
    RAISE EXCEPTION 'Movie character fields are invalid' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.md5((pg_catalog.jsonb_build_object(
    'operation', 'create_movie_character',
    'tmdb_movie_id', p_tmdb_movie_id,
    'name', pg_catalog.btrim(p_name),
    'tmdb_cast_id', p_tmdb_cast_id
  ) || CASE WHEN p_tvdb_character_id IS NULL THEN '{}'::JSONB
    ELSE pg_catalog.jsonb_build_object('tvdb_character_id', p_tvdb_character_id) END)::TEXT);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT audit.* INTO v_audit FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_audit.entity_type IS DISTINCT FROM 'movie_character'
       OR v_audit.action IS DISTINCT FROM 'create'
       OR v_audit.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used for a different operation' USING ERRCODE = '23505';
    END IF;
    SELECT role.* INTO v_role FROM public.movie_characters AS role WHERE role.id = v_audit.entity_id::UUID;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The role created by this request no longer exists' USING ERRCODE = '55000';
    END IF;
    RETURN private.movie_character_json(v_role, TRUE);
  END IF;

  SELECT media.id INTO v_media_id FROM public.media AS media
  WHERE media.kind = 'movie' AND media.content_id = p_tmdb_movie_id;
  IF v_media_id IS NULL THEN
    RAISE EXCEPTION 'Movie not found' USING ERRCODE = 'P0002';
  END IF;

  -- Two requests with different keys can register the same role at once: serialize them on the role's
  -- identity (the cast entry, or the name when there is none) so the second one finds the first one's role.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'movie_character:' || v_media_id::TEXT || ':'
      || COALESCE(p_tmdb_cast_id::TEXT, 'name:' || pg_catalog.lower(pg_catalog.btrim(p_name))),
    0
  ));

  IF p_tmdb_cast_id IS NOT NULL THEN
    SELECT role.* INTO v_role FROM public.movie_characters AS role
    WHERE role.media_id = v_media_id AND role.tmdb_cast_id = p_tmdb_cast_id;
  ELSE
    SELECT role.* INTO v_role FROM public.movie_characters AS role
    WHERE role.media_id = v_media_id
      AND role.tmdb_cast_id IS NULL
      AND pg_catalog.lower(role.name) = pg_catalog.lower(pg_catalog.btrim(p_name))
    ORDER BY role.created_at
    LIMIT 1;
  END IF;
  IF FOUND THEN
    RETURN private.movie_character_json(v_role, FALSE);
  END IF;

  INSERT INTO public.movie_characters (media_id, name, tmdb_cast_id, tvdb_character_id, created_by, updated_by)
  VALUES (v_media_id, pg_catalog.btrim(p_name), p_tmdb_cast_id, p_tvdb_character_id, p_actor_id, p_actor_id)
  RETURNING * INTO v_role;

  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields,
    request_id, request_fingerprint, metadata
  ) VALUES (
    pg_catalog.gen_random_uuid(), p_actor_id, 'movie_character', v_role.id::TEXT, 'create',
    NULL, pg_catalog.to_jsonb(v_role), ARRAY['name', 'tmdb_cast_id', 'tvdb_character_id']::TEXT[],
    p_request_id, v_fingerprint,
    pg_catalog.jsonb_build_object(
      'source', 'api_create_movie_character',
      'provenance', 'manual_confirmation',
      'tmdb_movie_id', p_tmdb_movie_id,
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );
  RETURN private.movie_character_json(v_role, TRUE);
END;
$function$;

-- api_update_movie_character_references
CREATE OR REPLACE FUNCTION public.api_update_movie_character_references(p_actor_id uuid, p_request_id uuid, p_movie_character_id uuid, p_expected_updated_at timestamp with time zone, p_references jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_fingerprint TEXT;
  v_audit public.audit_logs%ROWTYPE;
  v_role public.movie_characters%ROWTYPE;
  v_before JSONB;
  v_changed TEXT[] := ARRAY[]::TEXT[];
BEGIN
  PERFORM pg_catalog.set_config('app.mutation_origin', 'api', TRUE);
  PERFORM private.assert_character_admin(p_actor_id);

  IF p_request_id IS NULL OR p_movie_character_id IS NULL OR p_expected_updated_at IS NULL
     OR pg_catalog.jsonb_typeof(p_references) IS DISTINCT FROM 'object'
     OR p_references = '{}'::JSONB
     OR EXISTS (
       SELECT 1 FROM pg_catalog.jsonb_object_keys(p_references) AS field_name(name)
       WHERE field_name.name <> ALL (ARRAY['tmdb_cast_id', 'tvdb_character_id', 'wikidata_qid']::TEXT[])
     )
     OR (p_references ? 'tmdb_cast_id' AND p_references -> 'tmdb_cast_id' <> 'null'::JSONB AND (
       pg_catalog.jsonb_typeof(p_references -> 'tmdb_cast_id') IS DISTINCT FROM 'number'
       OR (p_references ->> 'tmdb_cast_id') !~ '^[1-9][0-9]{0,17}$'
     ))
     OR (p_references ? 'tvdb_character_id' AND p_references -> 'tvdb_character_id' <> 'null'::JSONB AND (
       pg_catalog.jsonb_typeof(p_references -> 'tvdb_character_id') IS DISTINCT FROM 'number'
       OR (p_references ->> 'tvdb_character_id') !~ '^[1-9][0-9]{0,17}$'
     ))
     OR (p_references ? 'wikidata_qid' AND p_references -> 'wikidata_qid' <> 'null'::JSONB AND (
       pg_catalog.jsonb_typeof(p_references -> 'wikidata_qid') IS DISTINCT FROM 'string'
       OR (p_references ->> 'wikidata_qid') !~ '^Q[1-9][0-9]*$'
     )) THEN
    RAISE EXCEPTION 'Movie character references are invalid' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'update_movie_character_references',
    'movie_character_id', p_movie_character_id,
    'references', p_references
  )::TEXT);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT audit.* INTO v_audit FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_audit.entity_type IS DISTINCT FROM 'movie_character'
       OR v_audit.entity_id IS DISTINCT FROM p_movie_character_id::TEXT
       OR v_audit.action IS DISTINCT FROM 'update_references'
       OR v_audit.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used for a different operation' USING ERRCODE = '23505';
    END IF;
    SELECT role.* INTO v_role FROM public.movie_characters AS role WHERE role.id = p_movie_character_id;
    IF NOT FOUND OR pg_catalog.to_jsonb(v_role) IS DISTINCT FROM v_audit.new_value THEN
      RAISE EXCEPTION 'The role changed after this request; reload before retrying' USING ERRCODE = '55000';
    END IF;
    RETURN private.movie_character_json(v_role, FALSE);
  END IF;

  SELECT role.* INTO v_role FROM public.movie_characters AS role
  WHERE role.id = p_movie_character_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Movie character does not exist' USING ERRCODE = '23503';
  END IF;
  IF v_role.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Movie character changed; reload before saving' USING ERRCODE = '55000';
  END IF;

  v_before := pg_catalog.to_jsonb(v_role);
  IF p_references ? 'tmdb_cast_id' THEN
    v_role.tmdb_cast_id := (p_references ->> 'tmdb_cast_id')::BIGINT;
    v_changed := pg_catalog.array_append(v_changed, 'tmdb_cast_id');
  END IF;
  IF p_references ? 'tvdb_character_id' THEN
    v_role.tvdb_character_id := (p_references ->> 'tvdb_character_id')::BIGINT;
    v_changed := pg_catalog.array_append(v_changed, 'tvdb_character_id');
  END IF;
  IF p_references ? 'wikidata_qid' THEN
    v_role.wikidata_qid := p_references ->> 'wikidata_qid';
    v_changed := pg_catalog.array_append(v_changed, 'wikidata_qid');
  END IF;
  UPDATE public.movie_characters AS role
  SET tmdb_cast_id = v_role.tmdb_cast_id, tvdb_character_id = v_role.tvdb_character_id,
      wikidata_qid = v_role.wikidata_qid,
      updated_by = p_actor_id, updated_at = pg_catalog.clock_timestamp()
  WHERE role.id = p_movie_character_id
  RETURNING role.* INTO v_role;

  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields,
    request_id, request_fingerprint, metadata
  ) VALUES (
    pg_catalog.gen_random_uuid(), p_actor_id, 'movie_character', v_role.id::TEXT, 'update_references',
    v_before, pg_catalog.to_jsonb(v_role), v_changed,
    p_request_id, v_fingerprint,
    pg_catalog.jsonb_build_object(
      'source', 'api_update_movie_character_references',
      'provenance', 'manual_confirmation',
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );
  RETURN private.movie_character_json(v_role, FALSE);
END;
$function$;

-- movie_character_json
CREATE OR REPLACE FUNCTION private.movie_character_json(p_role movie_characters, p_created boolean)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT pg_catalog.jsonb_build_object(
    'movie_character_id', p_role.id,
    'name', p_role.name,
    'tmdb_cast_id', p_role.tmdb_cast_id,
    'tvdb_character_id', p_role.tvdb_character_id,
    'wikidata_qid', p_role.wikidata_qid,
    'updated_at', p_role.updated_at,
    'character_id', p_role.character_id,
    'created', p_created
  );
$function$;

-- save_dubbing_project_editor_with_movie_characters
CREATE OR REPLACE FUNCTION public.save_dubbing_project_editor_with_movie_characters(p_actor_id uuid, p_request_id uuid, p_project_id bigint, p_expected_updated_at timestamp without time zone, p_project jsonb, p_crew jsonb, p_cast jsonb, p_new_movie_characters jsonb)
 RETURNS TABLE(project_id bigint, updated_at timestamp without time zone, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_draft RECORD;
  v_created JSONB;
  v_created_ids JSONB := '{}'::JSONB;
  v_cast JSONB;
BEGIN
  IF p_project ->> 'content_type' IS DISTINCT FROM 'movie'
     OR jsonb_typeof(p_cast) IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_new_movie_characters) IS DISTINCT FROM 'object'
     OR p_new_movie_characters = '{}'::JSONB THEN
    RAISE EXCEPTION 'New movie characters require a movie cast'
      USING ERRCODE = '22023';
  END IF;

  PERFORM private.assert_character_admin(p_actor_id);
  -- The first project of a movie creates its media row; the roles need it before the save does.
  PERFORM private.resolve_media('movie', (p_project ->> 'content_id')::BIGINT);

  -- Draft ids are creation request ids: the role creation replays by request id, so a retried save
  -- reuses the roles it already created.
  FOR v_draft IN SELECT key AS id, value AS role FROM jsonb_each(p_new_movie_characters) ORDER BY key
  LOOP
    IF v_draft.id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       OR v_draft.id = p_request_id::TEXT
       OR jsonb_typeof(v_draft.role) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_draft.role -> 'name') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_draft.role -> 'tvdb_character_id') NOT IN ('number', 'null')
       OR jsonb_typeof(v_draft.role -> 'tmdb_cast_id') NOT IN ('number', 'null')
       OR NOT p_cast @> jsonb_build_array(jsonb_build_object('movie_character_id', v_draft.id)) THEN
      RAISE EXCEPTION 'Invalid assignment for a new movie character'
        USING ERRCODE = '22023';
    END IF;

    v_created := public.api_create_movie_character(
      p_actor_id, v_draft.id::UUID, (p_project ->> 'content_id')::BIGINT,
      v_draft.role ->> 'name', (v_draft.role ->> 'tmdb_cast_id')::BIGINT,
      (v_draft.role ->> 'tvdb_character_id')::BIGINT
    );
    v_created_ids := v_created_ids || jsonb_build_object(v_draft.id, v_created ->> 'movie_character_id');
  END LOOP;

  SELECT jsonb_agg(
    CASE WHEN v_created_ids ? (item.value ->> 'movie_character_id')
      THEN jsonb_set(item.value, '{movie_character_id}', v_created_ids -> (item.value ->> 'movie_character_id'))
      ELSE item.value END
    ORDER BY item.position
  ) INTO v_cast
  FROM jsonb_array_elements(p_cast) WITH ORDINALITY AS item(value, position);

  RETURN QUERY SELECT * FROM public.save_dubbing_project_editor(
    p_actor_id, p_request_id, p_project_id, p_expected_updated_at, p_project, p_crew, v_cast
  );
END;
$function$;

-- api_create_show_character
CREATE OR REPLACE FUNCTION public.api_create_show_character(p_actor_id uuid, p_request_id uuid, p_tmdb_show_id bigint, p_name text, p_tmdb_credit_id text DEFAULT NULL, p_tvdb_character_id bigint DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_media_id BIGINT;
  v_fingerprint TEXT;
  v_audit public.audit_logs%ROWTYPE;
  v_role public.show_characters%ROWTYPE;
BEGIN
  PERFORM pg_catalog.set_config('app.mutation_origin', 'api', TRUE);
  PERFORM private.assert_character_admin(p_actor_id);

  IF p_request_id IS NULL OR p_tmdb_show_id IS NULL OR p_tmdb_show_id <= 0
     OR p_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_name)) NOT BETWEEN 1 AND 300
     OR (p_tmdb_credit_id IS NOT NULL AND p_tmdb_credit_id !~ '^[0-9a-f]{24}$')
     OR (p_tvdb_character_id IS NOT NULL AND p_tvdb_character_id <= 0) THEN
    RAISE EXCEPTION 'Show character fields are invalid' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.md5((pg_catalog.jsonb_build_object(
    'operation', 'create_show_character',
    'tmdb_show_id', p_tmdb_show_id,
    'name', pg_catalog.btrim(p_name),
    'tmdb_credit_id', p_tmdb_credit_id
  ) || CASE WHEN p_tvdb_character_id IS NULL THEN '{}'::JSONB
    ELSE pg_catalog.jsonb_build_object('tvdb_character_id', p_tvdb_character_id) END)::TEXT);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT audit.* INTO v_audit FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_audit.entity_type IS DISTINCT FROM 'show_character'
       OR v_audit.action IS DISTINCT FROM 'create'
       OR v_audit.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used for a different operation' USING ERRCODE = '23505';
    END IF;
    SELECT role.* INTO v_role FROM public.show_characters AS role WHERE role.id = v_audit.entity_id::UUID;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The role created by this request no longer exists' USING ERRCODE = '55000';
    END IF;
    RETURN private.show_character_json(v_role, TRUE);
  END IF;

  SELECT media.id INTO v_media_id FROM public.media AS media
  WHERE media.kind = 'tv' AND media.content_id = p_tmdb_show_id;
  IF v_media_id IS NULL THEN
    RAISE EXCEPTION 'Show not found' USING ERRCODE = 'P0002';
  END IF;

  -- Two requests with different keys can register the same role at once: serialize them on the role's
  -- identity (the TMDB credit, or the name when there is none) so the second one finds the first one's role.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'show_character:' || v_media_id::TEXT || ':'
      || COALESCE(p_tmdb_credit_id, 'name:' || pg_catalog.lower(pg_catalog.btrim(p_name))),
    0
  ));

  IF p_tmdb_credit_id IS NOT NULL THEN
    SELECT role.* INTO v_role FROM public.show_characters AS role
    WHERE role.media_id = v_media_id AND role.tmdb_credit_id = p_tmdb_credit_id;
  ELSE
    SELECT role.* INTO v_role FROM public.show_characters AS role
    WHERE role.media_id = v_media_id
      AND role.tmdb_credit_id IS NULL
      AND pg_catalog.lower(role.name) = pg_catalog.lower(pg_catalog.btrim(p_name))
    ORDER BY role.created_at
    LIMIT 1;
  END IF;
  IF FOUND THEN
    RETURN private.show_character_json(v_role, FALSE);
  END IF;

  INSERT INTO public.show_characters (media_id, name, tmdb_credit_id, tvdb_character_id, created_by, updated_by)
  VALUES (v_media_id, pg_catalog.btrim(p_name), p_tmdb_credit_id, p_tvdb_character_id, p_actor_id, p_actor_id)
  RETURNING * INTO v_role;

  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields,
    request_id, request_fingerprint, metadata
  ) VALUES (
    pg_catalog.gen_random_uuid(), p_actor_id, 'show_character', v_role.id::TEXT, 'create',
    NULL, pg_catalog.to_jsonb(v_role), ARRAY['name', 'tmdb_credit_id', 'tvdb_character_id']::TEXT[],
    p_request_id, v_fingerprint,
    pg_catalog.jsonb_build_object(
      'source', 'api_create_show_character',
      'provenance', 'manual_confirmation',
      'tmdb_show_id', p_tmdb_show_id,
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );
  RETURN private.show_character_json(v_role, TRUE);
END;
$function$;

-- api_update_show_character_references
CREATE OR REPLACE FUNCTION public.api_update_show_character_references(p_actor_id uuid, p_request_id uuid, p_show_character_id uuid, p_expected_updated_at timestamp with time zone, p_references jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_fingerprint TEXT;
  v_audit public.audit_logs%ROWTYPE;
  v_role public.show_characters%ROWTYPE;
  v_before JSONB;
  v_changed TEXT[] := ARRAY[]::TEXT[];
BEGIN
  PERFORM pg_catalog.set_config('app.mutation_origin', 'api', TRUE);
  PERFORM private.assert_character_admin(p_actor_id);

  IF p_request_id IS NULL OR p_show_character_id IS NULL OR p_expected_updated_at IS NULL
     OR pg_catalog.jsonb_typeof(p_references) IS DISTINCT FROM 'object'
     OR p_references = '{}'::JSONB
     OR EXISTS (
       SELECT 1 FROM pg_catalog.jsonb_object_keys(p_references) AS field_name(name)
       WHERE field_name.name <> ALL (ARRAY['tmdb_credit_id', 'tvdb_character_id', 'wikidata_qid']::TEXT[])
     )
     OR (p_references ? 'tmdb_credit_id' AND p_references -> 'tmdb_credit_id' <> 'null'::JSONB AND (
       pg_catalog.jsonb_typeof(p_references -> 'tmdb_credit_id') IS DISTINCT FROM 'string'
       OR (p_references ->> 'tmdb_credit_id') !~ '^[0-9a-f]{24}$'
     ))
     OR (p_references ? 'tvdb_character_id' AND p_references -> 'tvdb_character_id' <> 'null'::JSONB AND (
       pg_catalog.jsonb_typeof(p_references -> 'tvdb_character_id') IS DISTINCT FROM 'number'
       OR (p_references ->> 'tvdb_character_id') !~ '^[1-9][0-9]{0,17}$'
     ))
     OR (p_references ? 'wikidata_qid' AND p_references -> 'wikidata_qid' <> 'null'::JSONB AND (
       pg_catalog.jsonb_typeof(p_references -> 'wikidata_qid') IS DISTINCT FROM 'string'
       OR (p_references ->> 'wikidata_qid') !~ '^Q[1-9][0-9]*$'
     )) THEN
    RAISE EXCEPTION 'Show character references are invalid' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'update_show_character_references',
    'show_character_id', p_show_character_id,
    'references', p_references
  )::TEXT);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT audit.* INTO v_audit FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_audit.entity_type IS DISTINCT FROM 'show_character'
       OR v_audit.entity_id IS DISTINCT FROM p_show_character_id::TEXT
       OR v_audit.action IS DISTINCT FROM 'update_references'
       OR v_audit.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used for a different operation' USING ERRCODE = '23505';
    END IF;
    SELECT role.* INTO v_role FROM public.show_characters AS role WHERE role.id = p_show_character_id;
    IF NOT FOUND OR pg_catalog.to_jsonb(v_role) IS DISTINCT FROM v_audit.new_value THEN
      RAISE EXCEPTION 'The role changed after this request; reload before retrying' USING ERRCODE = '55000';
    END IF;
    RETURN private.show_character_json(v_role, FALSE);
  END IF;

  SELECT role.* INTO v_role FROM public.show_characters AS role
  WHERE role.id = p_show_character_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Show character does not exist' USING ERRCODE = '23503';
  END IF;
  IF v_role.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Show character changed; reload before saving' USING ERRCODE = '55000';
  END IF;

  v_before := pg_catalog.to_jsonb(v_role);
  IF p_references ? 'tmdb_credit_id' THEN
    v_role.tmdb_credit_id := p_references ->> 'tmdb_credit_id';
    v_changed := pg_catalog.array_append(v_changed, 'tmdb_credit_id');
  END IF;
  IF p_references ? 'tvdb_character_id' THEN
    v_role.tvdb_character_id := (p_references ->> 'tvdb_character_id')::BIGINT;
    v_changed := pg_catalog.array_append(v_changed, 'tvdb_character_id');
  END IF;
  IF p_references ? 'wikidata_qid' THEN
    v_role.wikidata_qid := p_references ->> 'wikidata_qid';
    v_changed := pg_catalog.array_append(v_changed, 'wikidata_qid');
  END IF;
  UPDATE public.show_characters AS role
  SET tmdb_credit_id = v_role.tmdb_credit_id, tvdb_character_id = v_role.tvdb_character_id,
      wikidata_qid = v_role.wikidata_qid,
      updated_by = p_actor_id, updated_at = pg_catalog.clock_timestamp()
  WHERE role.id = p_show_character_id
  RETURNING role.* INTO v_role;

  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields,
    request_id, request_fingerprint, metadata
  ) VALUES (
    pg_catalog.gen_random_uuid(), p_actor_id, 'show_character', v_role.id::TEXT, 'update_references',
    v_before, pg_catalog.to_jsonb(v_role), v_changed,
    p_request_id, v_fingerprint,
    pg_catalog.jsonb_build_object(
      'source', 'api_update_show_character_references',
      'provenance', 'manual_confirmation',
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );
  RETURN private.show_character_json(v_role, FALSE);
END;
$function$;

-- show_character_json
CREATE OR REPLACE FUNCTION private.show_character_json(p_role show_characters, p_created boolean)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT pg_catalog.jsonb_build_object(
    'show_character_id', p_role.id,
    'name', p_role.name,
    'tmdb_credit_id', p_role.tmdb_credit_id,
    'tvdb_character_id', p_role.tvdb_character_id,
    'wikidata_qid', p_role.wikidata_qid,
    'updated_at', p_role.updated_at,
    'character_id', p_role.character_id,
    'created', p_created
  );
$function$;

-- save_dubbing_project_editor_with_show_characters
CREATE OR REPLACE FUNCTION public.save_dubbing_project_editor_with_show_characters(p_actor_id uuid, p_request_id uuid, p_project_id bigint, p_expected_updated_at timestamp without time zone, p_project jsonb, p_crew jsonb, p_cast jsonb, p_new_show_characters jsonb)
 RETURNS TABLE(project_id bigint, updated_at timestamp without time zone, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_draft RECORD;
  v_created JSONB;
  v_created_ids JSONB := '{}'::JSONB;
  v_cast JSONB;
BEGIN
  IF p_project ->> 'content_type' IS DISTINCT FROM 'tv'
     OR jsonb_typeof(p_cast) IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_new_show_characters) IS DISTINCT FROM 'object'
     OR p_new_show_characters = '{}'::JSONB THEN
    RAISE EXCEPTION 'New show characters require a show cast'
      USING ERRCODE = '22023';
  END IF;

  PERFORM private.assert_character_admin(p_actor_id);
  -- The first project of a show creates its media row; the roles need it before the save does.
  PERFORM private.resolve_media('tv', (p_project ->> 'content_id')::BIGINT);

  -- Draft ids are creation request ids: the role creation replays by request id, so a retried save
  -- reuses the roles it already created.
  FOR v_draft IN SELECT key AS id, value AS role FROM jsonb_each(p_new_show_characters) ORDER BY key
  LOOP
    IF v_draft.id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       OR v_draft.id = p_request_id::TEXT
       OR jsonb_typeof(v_draft.role) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_draft.role -> 'name') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_draft.role -> 'tvdb_character_id') NOT IN ('number', 'null')
       OR jsonb_typeof(v_draft.role -> 'tmdb_credit_id') NOT IN ('string', 'null')
       OR NOT p_cast @> jsonb_build_array(jsonb_build_object('show_character_id', v_draft.id)) THEN
      RAISE EXCEPTION 'Invalid assignment for a new show character'
        USING ERRCODE = '22023';
    END IF;

    v_created := public.api_create_show_character(
      p_actor_id, v_draft.id::UUID, (p_project ->> 'content_id')::BIGINT,
      v_draft.role ->> 'name', v_draft.role ->> 'tmdb_credit_id',
      (v_draft.role ->> 'tvdb_character_id')::BIGINT
    );
    v_created_ids := v_created_ids || jsonb_build_object(v_draft.id, v_created ->> 'show_character_id');
  END LOOP;

  SELECT jsonb_agg(
    CASE WHEN v_created_ids ? (item.value ->> 'show_character_id')
      THEN jsonb_set(item.value, '{show_character_id}', v_created_ids -> (item.value ->> 'show_character_id'))
      ELSE item.value END
    ORDER BY item.position
  ) INTO v_cast
  FROM jsonb_array_elements(p_cast) WITH ORDINALITY AS item(value, position);

  RETURN QUERY SELECT * FROM public.save_dubbing_project_editor(
    p_actor_id, p_request_id, p_project_id, p_expected_updated_at, p_project, p_crew, v_cast
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.api_create_movie_character(UUID, UUID, BIGINT, TEXT, BIGINT, BIGINT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_create_movie_character(UUID, UUID, BIGINT, TEXT, BIGINT, BIGINT)
  TO service_role;
REVOKE ALL ON FUNCTION public.api_create_show_character(UUID, UUID, BIGINT, TEXT, TEXT, BIGINT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_create_show_character(UUID, UUID, BIGINT, TEXT, TEXT, BIGINT)
  TO service_role;

-- Nothing calls the previous signatures any more.
DROP FUNCTION public.api_create_movie_character(UUID, UUID, BIGINT, TEXT, BIGINT);
DROP FUNCTION public.api_create_show_character(UUID, UUID, BIGINT, TEXT, TEXT);
