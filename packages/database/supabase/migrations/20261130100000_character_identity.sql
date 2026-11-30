-- Global character identity (additive; compatible with the previously deployed website).
--
-- `characters` is one DubbingBase identity (default name + localized labels) that several per-title roles
-- (`game_characters`) can point to through the new nullable `game_characters.character_id`. Names never
-- establish a link: only the controlled admin functions below write it, always by role id, audited and
-- guarded by the role's updated_at so concurrent edits surface as a conflict.
--
-- Rollback / recovery: the old website neither reads nor writes the new table or column. To undo before any
-- data exists: UPDATE public.game_characters SET character_id = NULL; DROP the functions; DROP the column;
-- DROP TABLE public.characters. Once links exist, keep them: the foreign key is ON DELETE RESTRICT.

CREATE TABLE public.characters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 300),
  -- Optional display labels keyed by locale, e.g. {"fr": "Homère"}; they never rewrite a credit's text.
  localized_names JSONB NOT NULL DEFAULT '{}'::JSONB CHECK (jsonb_typeof(localized_names) = 'object'),
  created_by UUID NOT NULL REFERENCES auth.users(id),
  updated_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.characters ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public can read characters"
  ON public.characters FOR SELECT TO anon, authenticated
  USING (true);

REVOKE ALL ON TABLE public.characters FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.characters TO anon, authenticated, service_role;

ALTER TABLE public.game_characters
  ADD COLUMN character_id UUID REFERENCES public.characters(id) ON DELETE RESTRICT;

CREATE INDEX game_characters_character_id_idx
  ON public.game_characters (character_id)
  WHERE character_id IS NOT NULL;

-- Valid localized labels: an object of locale -> non-empty text (at most 300 characters).
CREATE FUNCTION private.is_valid_localized_names(p_names JSONB)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_typeof(p_names) = 'object'
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_each(p_names) AS label(locale, value)
      WHERE label.locale !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'
        OR pg_catalog.jsonb_typeof(label.value) IS DISTINCT FROM 'string'
        OR pg_catalog.length(pg_catalog.btrim(label.value #>> '{}')) NOT BETWEEN 1 AND 300
    );
$$;

-- Creates a global character and links one role to it in a single transaction, so no character row is ever
-- created unlinked. The name defaults to the role's name.
CREATE FUNCTION public.create_character_for_game_character(
  p_actor_id UUID,
  p_request_id UUID,
  p_game_character_id UUID,
  p_expected_updated_at TIMESTAMPTZ,
  p_name TEXT DEFAULT NULL
)
RETURNS TABLE(character_id UUID, game_character_id UUID, updated_at TIMESTAMPTZ, audit_log_id UUID, replayed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT;
  v_game_character public.game_characters%ROWTYPE;
  v_character public.characters%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_fingerprint TEXT;
  v_audit_id UUID;
  v_before JSONB;
  v_after JSONB;
BEGIN
  SELECT users.raw_app_meta_data ->> 'role' INTO v_role
  FROM auth.users AS users WHERE users.id = p_actor_id;
  IF p_actor_id IS NULL OR v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can create a character' USING ERRCODE = '42501';
  END IF;

  IF p_request_id IS NULL OR p_game_character_id IS NULL OR p_expected_updated_at IS NULL
     OR (p_name IS NOT NULL AND pg_catalog.length(pg_catalog.btrim(p_name)) NOT BETWEEN 1 AND 300) THEN
    RAISE EXCEPTION 'Character fields are invalid' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'create_character_for_game_character',
    'game_character_id', p_game_character_id,
    'expected_updated_at', p_expected_updated_at,
    'name', pg_catalog.btrim(p_name)
  )::TEXT);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.entity_type IS DISTINCT FROM 'game_character'
       OR v_existing_audit.entity_id IS DISTINCT FROM p_game_character_id::TEXT
       OR v_existing_audit.action IS DISTINCT FROM 'create_character_link'
       OR v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used for a different operation' USING ERRCODE = '23505';
    END IF;
    SELECT role.* INTO v_game_character FROM public.game_characters AS role
    WHERE role.id = p_game_character_id;
    IF NOT FOUND OR pg_catalog.to_jsonb(v_game_character) IS DISTINCT FROM v_existing_audit.new_value THEN
      RAISE EXCEPTION 'The role changed after this request; reload before retrying' USING ERRCODE = '55000';
    END IF;
    RETURN QUERY SELECT v_game_character.character_id, v_game_character.id,
      v_game_character.updated_at, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  SELECT role.* INTO v_game_character FROM public.game_characters AS role
  WHERE role.id = p_game_character_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Game character does not exist' USING ERRCODE = '23503';
  END IF;
  IF v_game_character.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Game character changed; reload before saving' USING ERRCODE = '55000';
  END IF;
  IF v_game_character.character_id IS NOT NULL THEN
    RAISE EXCEPTION 'Game character is already linked to a character' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.characters (name, created_by, updated_by)
  VALUES (COALESCE(pg_catalog.btrim(p_name), v_game_character.name), p_actor_id, p_actor_id)
  RETURNING * INTO v_character;

  v_before := pg_catalog.to_jsonb(v_game_character);
  UPDATE public.game_characters AS role
  SET character_id = v_character.id, updated_by = p_actor_id, updated_at = pg_catalog.clock_timestamp()
  WHERE role.id = p_game_character_id
  RETURNING role.* INTO v_game_character;
  v_after := pg_catalog.to_jsonb(v_game_character);

  v_audit_id := pg_catalog.gen_random_uuid();
  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields,
    request_id, request_fingerprint, metadata
  ) VALUES (
    v_audit_id, p_actor_id, 'game_character', v_game_character.id::TEXT, 'create_character_link',
    v_before, v_after, ARRAY['character_id']::TEXT[],
    p_request_id, v_fingerprint,
    pg_catalog.jsonb_build_object(
      'source', 'create_character_for_game_character',
      'provenance', 'manual_confirmation',
      'created_character', pg_catalog.to_jsonb(v_character),
      'igdb_game_id', private.media_content_id(v_game_character.media_id),
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );

  RETURN QUERY SELECT v_character.id, v_game_character.id, v_game_character.updated_at, v_audit_id, FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.create_character_for_game_character(UUID, UUID, UUID, TIMESTAMPTZ, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_character_for_game_character(UUID, UUID, UUID, TIMESTAMPTZ, TEXT)
  TO service_role;

-- Links a role to an existing character, moves it to another one, or unlinks it (p_character_id NULL).
CREATE FUNCTION public.set_game_character_character(
  p_actor_id UUID,
  p_request_id UUID,
  p_game_character_id UUID,
  p_expected_updated_at TIMESTAMPTZ,
  p_character_id UUID
)
RETURNS TABLE(game_character_id UUID, character_id UUID, updated_at TIMESTAMPTZ, audit_log_id UUID, replayed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT;
  v_game_character public.game_characters%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_fingerprint TEXT;
  v_audit_id UUID;
  v_before JSONB;
  v_action TEXT;
BEGIN
  SELECT users.raw_app_meta_data ->> 'role' INTO v_role
  FROM auth.users AS users WHERE users.id = p_actor_id;
  IF p_actor_id IS NULL OR v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can change a character link' USING ERRCODE = '42501';
  END IF;

  IF p_request_id IS NULL OR p_game_character_id IS NULL OR p_expected_updated_at IS NULL THEN
    RAISE EXCEPTION 'Character link fields are invalid' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'set_game_character_character',
    'game_character_id', p_game_character_id,
    'expected_updated_at', p_expected_updated_at,
    'character_id', p_character_id
  )::TEXT);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.entity_type IS DISTINCT FROM 'game_character'
       OR v_existing_audit.entity_id IS DISTINCT FROM p_game_character_id::TEXT
       OR v_existing_audit.action NOT IN ('link_character', 'unlink_character')
       OR v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used for a different operation' USING ERRCODE = '23505';
    END IF;
    SELECT role.* INTO v_game_character FROM public.game_characters AS role
    WHERE role.id = p_game_character_id;
    IF NOT FOUND OR pg_catalog.to_jsonb(v_game_character) IS DISTINCT FROM v_existing_audit.new_value THEN
      RAISE EXCEPTION 'The role changed after this request; reload before retrying' USING ERRCODE = '55000';
    END IF;
    RETURN QUERY SELECT v_game_character.id, v_game_character.character_id,
      v_game_character.updated_at, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  SELECT role.* INTO v_game_character FROM public.game_characters AS role
  WHERE role.id = p_game_character_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Game character does not exist' USING ERRCODE = '23503';
  END IF;
  IF v_game_character.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Game character changed; reload before saving' USING ERRCODE = '55000';
  END IF;
  IF v_game_character.character_id IS NOT DISTINCT FROM p_character_id THEN
    RAISE EXCEPTION 'The role already has this character link' USING ERRCODE = '22023';
  END IF;
  IF p_character_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.characters AS character WHERE character.id = p_character_id FOR SHARE
  ) THEN
    RAISE EXCEPTION 'Character does not exist' USING ERRCODE = '23503';
  END IF;

  v_before := pg_catalog.to_jsonb(v_game_character);
  v_action := CASE WHEN p_character_id IS NULL THEN 'unlink_character' ELSE 'link_character' END;
  UPDATE public.game_characters AS role
  SET character_id = p_character_id, updated_by = p_actor_id, updated_at = pg_catalog.clock_timestamp()
  WHERE role.id = p_game_character_id
  RETURNING role.* INTO v_game_character;

  v_audit_id := pg_catalog.gen_random_uuid();
  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields,
    request_id, request_fingerprint, metadata
  ) VALUES (
    v_audit_id, p_actor_id, 'game_character', v_game_character.id::TEXT, v_action,
    v_before, pg_catalog.to_jsonb(v_game_character), ARRAY['character_id']::TEXT[],
    p_request_id, v_fingerprint,
    pg_catalog.jsonb_build_object(
      'source', 'set_game_character_character',
      'provenance', 'manual_confirmation',
      'igdb_game_id', private.media_content_id(v_game_character.media_id),
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );

  RETURN QUERY SELECT v_game_character.id, v_game_character.character_id,
    v_game_character.updated_at, v_audit_id, FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.set_game_character_character(UUID, UUID, UUID, TIMESTAMPTZ, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_game_character_character(UUID, UUID, UUID, TIMESTAMPTZ, UUID)
  TO service_role;

-- Edits a character's default name and localized labels. A NULL argument leaves that field unchanged.
CREATE FUNCTION public.update_character_names(
  p_actor_id UUID,
  p_request_id UUID,
  p_character_id UUID,
  p_expected_updated_at TIMESTAMPTZ,
  p_name TEXT DEFAULT NULL,
  p_localized_names JSONB DEFAULT NULL
)
RETURNS TABLE(character_id UUID, updated_at TIMESTAMPTZ, audit_log_id UUID, replayed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT;
  v_character public.characters%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_fingerprint TEXT;
  v_audit_id UUID;
  v_before JSONB;
BEGIN
  SELECT users.raw_app_meta_data ->> 'role' INTO v_role
  FROM auth.users AS users WHERE users.id = p_actor_id;
  IF p_actor_id IS NULL OR v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can edit a character' USING ERRCODE = '42501';
  END IF;

  IF p_request_id IS NULL OR p_character_id IS NULL OR p_expected_updated_at IS NULL
     OR (p_name IS NULL AND p_localized_names IS NULL)
     OR (p_name IS NOT NULL AND pg_catalog.length(pg_catalog.btrim(p_name)) NOT BETWEEN 1 AND 300)
     OR (p_localized_names IS NOT NULL AND NOT private.is_valid_localized_names(p_localized_names)) THEN
    RAISE EXCEPTION 'Character fields are invalid' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'update_character_names',
    'character_id', p_character_id,
    'expected_updated_at', p_expected_updated_at,
    'name', pg_catalog.btrim(p_name),
    'localized_names', p_localized_names
  )::TEXT);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.entity_type IS DISTINCT FROM 'character'
       OR v_existing_audit.entity_id IS DISTINCT FROM p_character_id::TEXT
       OR v_existing_audit.action IS DISTINCT FROM 'update'
       OR v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used for a different operation' USING ERRCODE = '23505';
    END IF;
    SELECT character.* INTO v_character FROM public.characters AS character
    WHERE character.id = p_character_id;
    IF NOT FOUND OR pg_catalog.to_jsonb(v_character) IS DISTINCT FROM v_existing_audit.new_value THEN
      RAISE EXCEPTION 'The character changed after this request; reload before retrying'
        USING ERRCODE = '55000';
    END IF;
    RETURN QUERY SELECT v_character.id, v_character.updated_at, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  SELECT character.* INTO v_character FROM public.characters AS character
  WHERE character.id = p_character_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Character does not exist' USING ERRCODE = '23503';
  END IF;
  IF v_character.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Character changed; reload before saving' USING ERRCODE = '55000';
  END IF;

  v_before := pg_catalog.to_jsonb(v_character);
  UPDATE public.characters AS character
  SET name = COALESCE(pg_catalog.btrim(p_name), character.name),
      localized_names = COALESCE(p_localized_names, character.localized_names),
      updated_by = p_actor_id,
      updated_at = pg_catalog.clock_timestamp()
  WHERE character.id = p_character_id
  RETURNING character.* INTO v_character;

  v_audit_id := pg_catalog.gen_random_uuid();
  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields,
    request_id, request_fingerprint, metadata
  ) VALUES (
    v_audit_id, p_actor_id, 'character', v_character.id::TEXT, 'update',
    v_before, pg_catalog.to_jsonb(v_character),
    ARRAY(
      SELECT field FROM (VALUES ('name', p_name IS NOT NULL),
        ('localized_names', p_localized_names IS NOT NULL)) AS changed(field, is_set)
      WHERE is_set
    )::TEXT[],
    p_request_id, v_fingerprint,
    pg_catalog.jsonb_build_object(
      'source', 'update_character_names',
      'provenance', 'manual_confirmation',
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );

  RETURN QUERY SELECT v_character.id, v_character.updated_at, v_audit_id, FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.update_character_names(UUID, UUID, UUID, TIMESTAMPTZ, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_character_names(UUID, UUID, UUID, TIMESTAMPTZ, TEXT, JSONB)
  TO service_role;

-- The new column adds a `character_id` key to to_jsonb(game_characters). A reference update audited before
-- this migration has no such key, so its replay comparison must ignore it; otherwise retrying the same
-- request id across the deploy would report a false conflict. updated_at still detects real later changes.
CREATE OR REPLACE FUNCTION public.update_game_character_references(p_actor_id uuid, p_request_id uuid, p_game_character_id uuid, p_expected_updated_at timestamp with time zone, p_references jsonb)
 RETURNS TABLE(game_character_id uuid, updated_at timestamp with time zone, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_character public.game_characters%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_role TEXT;
  v_fingerprint TEXT;
  v_audit_id UUID;
  v_before JSONB;
  v_after JSONB;
BEGIN
  SELECT users.raw_app_meta_data ->> 'role'
  INTO v_role
  FROM auth.users AS users
  WHERE users.id = p_actor_id;
  IF p_actor_id IS NULL OR v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can update game character references'
      USING ERRCODE = '42501';
  END IF;

  IF p_request_id IS NULL OR p_game_character_id IS NULL OR p_expected_updated_at IS NULL
     OR jsonb_typeof(p_references) IS DISTINCT FROM 'object'
     OR p_references = '{}'::JSONB
     OR EXISTS (
       SELECT 1 FROM jsonb_object_keys(p_references) AS field_name(name)
       WHERE field_name.name <> ALL (ARRAY['igdb_character_id', 'wikidata_qid']::TEXT[])
     )
     OR (p_references ? 'igdb_character_id' AND
       p_references -> 'igdb_character_id' <> 'null'::JSONB AND (
         jsonb_typeof(p_references -> 'igdb_character_id') IS DISTINCT FROM 'number'
         OR (p_references ->> 'igdb_character_id') !~ '^[1-9][0-9]{0,17}$'
       ))
     OR (p_references ? 'wikidata_qid' AND
       p_references -> 'wikidata_qid' <> 'null'::JSONB AND (
         jsonb_typeof(p_references -> 'wikidata_qid') IS DISTINCT FROM 'string'
         OR (p_references ->> 'wikidata_qid') !~ '^Q[1-9][0-9]*$'
       )) THEN
    RAISE EXCEPTION 'Game character references are invalid'
      USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'game_character_id', p_game_character_id,
    'expected_updated_at', p_expected_updated_at,
    'references', p_references
  )::TEXT);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.entity_type IS DISTINCT FROM 'game_character'
       OR v_existing_audit.entity_id IS DISTINCT FROM p_game_character_id::TEXT
       OR v_existing_audit.action IS DISTINCT FROM 'update'
       OR v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used for a different operation'
        USING ERRCODE = '23505';
    END IF;

    SELECT character.* INTO v_character
    FROM public.game_characters AS character
    WHERE character.id = p_game_character_id;
    IF NOT FOUND OR to_jsonb(v_character) - 'character_id' IS DISTINCT FROM v_existing_audit.new_value - 'character_id' THEN
      RAISE EXCEPTION 'The character changed after this reference update; reload before retrying'
        USING ERRCODE = '55000';
    END IF;
    RETURN QUERY SELECT v_character.id, v_character.updated_at, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  SELECT character.* INTO v_character
  FROM public.game_characters AS character
  WHERE character.id = p_game_character_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Game character does not exist' USING ERRCODE = '23503';
  END IF;
  IF v_character.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Game character references changed; reload before saving'
      USING ERRCODE = '55000';
  END IF;

  v_before := pg_catalog.to_jsonb(v_character);
  UPDATE public.game_characters AS character
  SET igdb_character_id = CASE WHEN p_references ? 'igdb_character_id'
        THEN CASE WHEN p_references -> 'igdb_character_id' = 'null'::JSONB
          THEN NULL ELSE (p_references ->> 'igdb_character_id')::BIGINT END
        ELSE character.igdb_character_id END,
      wikidata_qid = CASE WHEN p_references ? 'wikidata_qid'
        THEN p_references ->> 'wikidata_qid' ELSE character.wikidata_qid END,
      updated_by = p_actor_id,
      updated_at = pg_catalog.clock_timestamp()
  WHERE character.id = p_game_character_id
  RETURNING character.* INTO v_character;
  v_after := pg_catalog.to_jsonb(v_character);

  v_audit_id := pg_catalog.gen_random_uuid();
  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields,
    request_id, request_fingerprint, metadata
  ) VALUES (
    v_audit_id, p_actor_id, 'game_character', v_character.id::TEXT, 'update',
    v_before, v_after, ARRAY(SELECT jsonb_object_keys(p_references))::TEXT[],
    p_request_id, v_fingerprint,
    pg_catalog.jsonb_build_object(
      'source', 'update_game_character_references',
      'provenance', 'manual_confirmation',
      'igdb_game_id', private.media_content_id(v_character.media_id),
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );

  RETURN QUERY SELECT v_character.id, v_character.updated_at, v_audit_id, FALSE;
END;
$function$
;

REVOKE ALL ON FUNCTION private.is_valid_localized_names(JSONB) FROM PUBLIC, anon, authenticated;
