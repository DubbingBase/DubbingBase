-- Movie characters: the per-title roles of a film, linked to global DubbingBase characters.
--
-- Games keep `game_characters`; a film's roles live in their own table so neither medium carries the other's
-- columns. A role of a film stands for one TMDB cast entry (`tmdb_cast_id`, TMDB's `cast_id`), so a person who
-- plays two characters has two roles. Like game roles, a movie role only carries the link to a global
-- character (`character_id`): credits are never touched, and names never link anything.
--
-- The functions below are the public API surface, mirroring the game ones: administrators only, one audit row
-- per request id, a retry with the same request id replays the result, and the role's `updated_at` guards
-- concurrent edits. The website does not call them yet.
--
-- Rollback / recovery: the website's movie character routes call these functions, so roll back or disable
-- those routes first (they answer 500 once the functions are gone, even while the table is empty). Then,
-- before any data exists: DROP the functions, then DROP TABLE public.movie_characters. Once links exist, keep
-- them: the foreign keys are ON DELETE RESTRICT.

CREATE TABLE public.movie_characters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  media_id BIGINT NOT NULL REFERENCES public.media(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 300),
  -- TMDB's `cast_id` of the entry in this movie's credits (not the person's TMDB id).
  tmdb_cast_id BIGINT CHECK (tmdb_cast_id IS NULL OR tmdb_cast_id > 0),
  wikidata_qid TEXT CHECK (wikidata_qid IS NULL OR wikidata_qid ~ '^Q[1-9][0-9]*$'),
  character_id UUID REFERENCES public.characters(id) ON DELETE RESTRICT,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  updated_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX movie_characters_tmdb_cast_idx
  ON public.movie_characters (media_id, tmdb_cast_id)
  WHERE tmdb_cast_id IS NOT NULL;
CREATE INDEX movie_characters_media_name_idx
  ON public.movie_characters (media_id, lower(name), id);
CREATE INDEX movie_characters_character_id_idx
  ON public.movie_characters (character_id)
  WHERE character_id IS NOT NULL;

ALTER TABLE public.movie_characters ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public can read movie characters"
  ON public.movie_characters FOR SELECT TO anon, authenticated
  USING (true);

-- Writes only go through the controlled functions below.
REVOKE ALL ON TABLE public.movie_characters FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.movie_characters TO anon, authenticated, service_role;

CREATE FUNCTION private.assert_character_admin(p_actor_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_actor_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM auth.users AS users
    WHERE users.id = p_actor_id AND users.raw_app_meta_data ->> 'role' = 'admin'
  ) THEN
    RAISE EXCEPTION 'Only an administrator can change characters' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.assert_character_admin(UUID) FROM PUBLIC, anon, authenticated, service_role;

-- A role as the API returns it.
CREATE FUNCTION private.movie_character_json(p_role public.movie_characters, p_created BOOLEAN)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'movie_character_id', p_role.id,
    'name', p_role.name,
    'tmdb_cast_id', p_role.tmdb_cast_id,
    'wikidata_qid', p_role.wikidata_qid,
    'updated_at', p_role.updated_at,
    'character_id', p_role.character_id,
    'created', p_created
  );
$$;
REVOKE ALL ON FUNCTION private.movie_character_json(public.movie_characters, BOOLEAN)
  FROM PUBLIC, anon, authenticated, service_role;

-- Registers the role of a movie's cast entry, or returns the one that already exists: by TMDB cast entry
-- when one is given, otherwise by name ignoring case.
CREATE FUNCTION public.api_create_movie_character(
  p_actor_id UUID,
  p_request_id UUID,
  p_tmdb_movie_id BIGINT,
  p_name TEXT,
  p_tmdb_cast_id BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
     OR (p_tmdb_cast_id IS NOT NULL AND p_tmdb_cast_id <= 0) THEN
    RAISE EXCEPTION 'Movie character fields are invalid' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'create_movie_character',
    'tmdb_movie_id', p_tmdb_movie_id,
    'name', pg_catalog.btrim(p_name),
    'tmdb_cast_id', p_tmdb_cast_id
  )::TEXT);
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

  INSERT INTO public.movie_characters (media_id, name, tmdb_cast_id, created_by, updated_by)
  VALUES (v_media_id, pg_catalog.btrim(p_name), p_tmdb_cast_id, p_actor_id, p_actor_id)
  RETURNING * INTO v_role;

  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields,
    request_id, request_fingerprint, metadata
  ) VALUES (
    pg_catalog.gen_random_uuid(), p_actor_id, 'movie_character', v_role.id::TEXT, 'create',
    NULL, pg_catalog.to_jsonb(v_role), ARRAY['name', 'tmdb_cast_id']::TEXT[],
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
$$;
REVOKE ALL ON FUNCTION public.api_create_movie_character(UUID, UUID, BIGINT, TEXT, BIGINT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_create_movie_character(UUID, UUID, BIGINT, TEXT, BIGINT)
  TO service_role;

-- Sets or clears a role's TMDB cast entry and Wikidata references.
CREATE FUNCTION public.api_update_movie_character_references(
  p_actor_id UUID,
  p_request_id UUID,
  p_movie_character_id UUID,
  p_expected_updated_at TIMESTAMPTZ,
  p_references JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
       WHERE field_name.name <> ALL (ARRAY['tmdb_cast_id', 'wikidata_qid']::TEXT[])
     )
     OR (p_references ? 'tmdb_cast_id' AND p_references -> 'tmdb_cast_id' <> 'null'::JSONB AND (
       pg_catalog.jsonb_typeof(p_references -> 'tmdb_cast_id') IS DISTINCT FROM 'number'
       OR (p_references ->> 'tmdb_cast_id') !~ '^[1-9][0-9]{0,17}$'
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
  IF p_references ? 'wikidata_qid' THEN
    v_role.wikidata_qid := p_references ->> 'wikidata_qid';
    v_changed := pg_catalog.array_append(v_changed, 'wikidata_qid');
  END IF;
  UPDATE public.movie_characters AS role
  SET tmdb_cast_id = v_role.tmdb_cast_id, wikidata_qid = v_role.wikidata_qid,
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
$$;
REVOKE ALL ON FUNCTION public.api_update_movie_character_references(UUID, UUID, UUID, TIMESTAMPTZ, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_update_movie_character_references(UUID, UUID, UUID, TIMESTAMPTZ, JSONB)
  TO service_role;

-- Links a role to an existing character, moves it to another one, or unlinks it (p_character_id NULL).
CREATE FUNCTION public.api_set_movie_character_character(
  p_actor_id UUID,
  p_request_id UUID,
  p_movie_character_id UUID,
  p_expected_updated_at TIMESTAMPTZ,
  p_character_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_fingerprint TEXT;
  v_audit public.audit_logs%ROWTYPE;
  v_role public.movie_characters%ROWTYPE;
  v_before JSONB;
BEGIN
  PERFORM pg_catalog.set_config('app.mutation_origin', 'api', TRUE);
  PERFORM private.assert_character_admin(p_actor_id);

  IF p_request_id IS NULL OR p_movie_character_id IS NULL OR p_expected_updated_at IS NULL THEN
    RAISE EXCEPTION 'Character link fields are invalid' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'set_movie_character_character',
    'movie_character_id', p_movie_character_id,
    'character_id', p_character_id
  )::TEXT);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT audit.* INTO v_audit FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_audit.entity_type IS DISTINCT FROM 'movie_character'
       OR v_audit.entity_id IS DISTINCT FROM p_movie_character_id::TEXT
       OR v_audit.action NOT IN ('link_character', 'unlink_character')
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
  IF v_role.character_id IS NOT DISTINCT FROM p_character_id THEN
    RAISE EXCEPTION 'The role already has this character link' USING ERRCODE = '22023';
  END IF;
  IF p_character_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.characters AS character WHERE character.id = p_character_id FOR SHARE
  ) THEN
    RAISE EXCEPTION 'Character does not exist' USING ERRCODE = '23503';
  END IF;

  v_before := pg_catalog.to_jsonb(v_role);
  UPDATE public.movie_characters AS role
  SET character_id = p_character_id, updated_by = p_actor_id, updated_at = pg_catalog.clock_timestamp()
  WHERE role.id = p_movie_character_id
  RETURNING role.* INTO v_role;

  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields,
    request_id, request_fingerprint, metadata
  ) VALUES (
    pg_catalog.gen_random_uuid(), p_actor_id, 'movie_character', v_role.id::TEXT,
    CASE WHEN p_character_id IS NULL THEN 'unlink_character' ELSE 'link_character' END,
    v_before, pg_catalog.to_jsonb(v_role), ARRAY['character_id']::TEXT[],
    p_request_id, v_fingerprint,
    pg_catalog.jsonb_build_object(
      'source', 'api_set_movie_character_character',
      'provenance', 'manual_confirmation',
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );
  RETURN private.movie_character_json(v_role, FALSE);
END;
$$;
REVOKE ALL ON FUNCTION public.api_set_movie_character_character(UUID, UUID, UUID, TIMESTAMPTZ, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_set_movie_character_character(UUID, UUID, UUID, TIMESTAMPTZ, UUID)
  TO service_role;

-- Creates a DubbingBase character (named like the role unless a name is given) and links the role to it.
-- Refused when the role is already linked.
CREATE FUNCTION public.api_create_character_for_movie_character(
  p_actor_id UUID,
  p_request_id UUID,
  p_movie_character_id UUID,
  p_expected_updated_at TIMESTAMPTZ,
  p_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_fingerprint TEXT;
  v_audit public.audit_logs%ROWTYPE;
  v_role public.movie_characters%ROWTYPE;
  v_character public.characters%ROWTYPE;
  v_before JSONB;
BEGIN
  PERFORM pg_catalog.set_config('app.mutation_origin', 'api', TRUE);
  PERFORM private.assert_character_admin(p_actor_id);

  IF p_request_id IS NULL OR p_movie_character_id IS NULL OR p_expected_updated_at IS NULL
     OR (p_name IS NOT NULL AND pg_catalog.length(pg_catalog.btrim(p_name)) NOT BETWEEN 1 AND 300) THEN
    RAISE EXCEPTION 'Character fields are invalid' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'create_character_for_movie_character',
    'movie_character_id', p_movie_character_id,
    'name', pg_catalog.btrim(p_name)
  )::TEXT);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT audit.* INTO v_audit FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_audit.entity_type IS DISTINCT FROM 'movie_character'
       OR v_audit.entity_id IS DISTINCT FROM p_movie_character_id::TEXT
       OR v_audit.action IS DISTINCT FROM 'create_character_link'
       OR v_audit.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used for a different operation' USING ERRCODE = '23505';
    END IF;
    SELECT role.* INTO v_role FROM public.movie_characters AS role WHERE role.id = p_movie_character_id;
    IF NOT FOUND OR pg_catalog.to_jsonb(v_role) IS DISTINCT FROM v_audit.new_value THEN
      RAISE EXCEPTION 'The role changed after this request; reload before retrying' USING ERRCODE = '55000';
    END IF;
    RETURN private.movie_character_json(v_role, TRUE);
  END IF;

  SELECT role.* INTO v_role FROM public.movie_characters AS role
  WHERE role.id = p_movie_character_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Movie character does not exist' USING ERRCODE = '23503';
  END IF;
  IF v_role.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Movie character changed; reload before saving' USING ERRCODE = '55000';
  END IF;
  IF v_role.character_id IS NOT NULL THEN
    RAISE EXCEPTION 'Movie character is already linked to a character' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.characters (name, created_by, updated_by)
  VALUES (COALESCE(pg_catalog.btrim(p_name), v_role.name), p_actor_id, p_actor_id)
  RETURNING * INTO v_character;

  v_before := pg_catalog.to_jsonb(v_role);
  UPDATE public.movie_characters AS role
  SET character_id = v_character.id, updated_by = p_actor_id, updated_at = pg_catalog.clock_timestamp()
  WHERE role.id = p_movie_character_id
  RETURNING role.* INTO v_role;

  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields,
    request_id, request_fingerprint, metadata
  ) VALUES (
    pg_catalog.gen_random_uuid(), p_actor_id, 'movie_character', v_role.id::TEXT, 'create_character_link',
    v_before, pg_catalog.to_jsonb(v_role), ARRAY['character_id']::TEXT[],
    p_request_id, v_fingerprint,
    pg_catalog.jsonb_build_object(
      'source', 'api_create_character_for_movie_character',
      'provenance', 'manual_confirmation',
      'created_character', pg_catalog.to_jsonb(v_character),
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );
  RETURN private.movie_character_json(v_role, TRUE);
END;
$$;
REVOKE ALL ON FUNCTION public.api_create_character_for_movie_character(UUID, UUID, UUID, TIMESTAMPTZ, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_create_character_for_movie_character(UUID, UUID, UUID, TIMESTAMPTZ, TEXT)
  TO service_role;
