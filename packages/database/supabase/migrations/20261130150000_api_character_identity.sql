-- Public API access to the global character link (additive; the website does not call these).
--
-- Wrappers around the admin functions from 20261130100000 that record the change as made through the API
-- (`app.mutation_origin = 'api'`, like the other api_* functions) and return the role as JSON. They add one
-- thing the website does not need: a retry with the same idempotency key. The API reads the role's version
-- again on every request, so a retry of a request that already succeeded carries the newer version and
-- would be refused as a different operation. When the request id already has an audit for this role and
-- operation, the wrappers pass the version that audit was made against, so the inner function replays it;
-- any other reuse of the request id is still refused (SQLSTATE 23505).

CREATE FUNCTION public.api_set_game_character_character(
  p_actor_id UUID,
  p_request_id UUID,
  p_game_character_id UUID,
  p_expected_updated_at TIMESTAMPTZ,
  p_character_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_audit public.audit_logs%ROWTYPE;
  v_expected TIMESTAMPTZ := p_expected_updated_at;
  v_role public.game_characters%ROWTYPE;
BEGIN
  PERFORM pg_catalog.set_config('app.mutation_origin', 'api', TRUE);

  SELECT audit.* INTO v_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND
     AND v_audit.entity_type = 'game_character'
     AND v_audit.entity_id = p_game_character_id::TEXT
     AND v_audit.action IN ('link_character', 'unlink_character')
     AND v_audit.previous_value ->> 'updated_at' IS NOT NULL THEN
    v_expected := (v_audit.previous_value ->> 'updated_at')::TIMESTAMPTZ;
  END IF;

  PERFORM public.set_game_character_character(
    p_actor_id, p_request_id, p_game_character_id, v_expected, p_character_id
  );

  SELECT role.* INTO v_role FROM public.game_characters AS role WHERE role.id = p_game_character_id;
  RETURN pg_catalog.jsonb_build_object(
    'game_character_id', v_role.id,
    'name', v_role.name,
    'igdb_character_id', v_role.igdb_character_id,
    'wikidata_qid', v_role.wikidata_qid,
    'updated_at', v_role.updated_at,
    'character_id', v_role.character_id,
    'created', FALSE
  );
END;
$$;

REVOKE ALL ON FUNCTION public.api_set_game_character_character(UUID, UUID, UUID, TIMESTAMPTZ, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_set_game_character_character(UUID, UUID, UUID, TIMESTAMPTZ, UUID)
  TO service_role;

CREATE FUNCTION public.api_create_character_for_game_character(
  p_actor_id UUID,
  p_request_id UUID,
  p_game_character_id UUID,
  p_expected_updated_at TIMESTAMPTZ,
  p_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_audit public.audit_logs%ROWTYPE;
  v_expected TIMESTAMPTZ := p_expected_updated_at;
  v_role public.game_characters%ROWTYPE;
BEGIN
  PERFORM pg_catalog.set_config('app.mutation_origin', 'api', TRUE);

  SELECT audit.* INTO v_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND
     AND v_audit.entity_type = 'game_character'
     AND v_audit.entity_id = p_game_character_id::TEXT
     AND v_audit.action = 'create_character_link'
     AND v_audit.previous_value ->> 'updated_at' IS NOT NULL THEN
    v_expected := (v_audit.previous_value ->> 'updated_at')::TIMESTAMPTZ;
  END IF;

  PERFORM public.create_character_for_game_character(
    p_actor_id, p_request_id, p_game_character_id, v_expected, p_name
  );

  SELECT role.* INTO v_role FROM public.game_characters AS role WHERE role.id = p_game_character_id;
  RETURN pg_catalog.jsonb_build_object(
    'game_character_id', v_role.id,
    'name', v_role.name,
    'igdb_character_id', v_role.igdb_character_id,
    'wikidata_qid', v_role.wikidata_qid,
    'updated_at', v_role.updated_at,
    'character_id', v_role.character_id,
    'created', TRUE
  );
END;
$$;

REVOKE ALL ON FUNCTION public.api_create_character_for_game_character(UUID, UUID, UUID, TIMESTAMPTZ, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_create_character_for_game_character(UUID, UUID, UUID, TIMESTAMPTZ, TEXT)
  TO service_role;
