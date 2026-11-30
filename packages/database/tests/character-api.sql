-- Run in a disposable local database after the API character identity migration.
-- The transaction leaves no fixtures behind.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

INSERT INTO auth.users (id, raw_app_meta_data) VALUES
  ('00000000-0000-0000-0000-00005636a103', '{"role":"admin"}'::JSONB),
  ('00000000-0000-0000-0000-00005636a104', '{"role":"editor"}'::JSONB);

SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_admin UUID := '00000000-0000-0000-0000-00005636a103';
  v_editor UUID := '00000000-0000-0000-0000-00005636a104';
  v_role_a UUID;
  v_role_b UUID;
  v_updated_at TIMESTAMPTZ;
  v_first JSONB;
  v_retry JSONB;
  v_character UUID;
  v_count INTEGER;
BEGIN
  SELECT result.game_character_id INTO v_role_a FROM public.create_game_character(
    v_admin, '40000000-0000-4000-8000-00005636a101', 563661001, 'The Curator') AS result;
  SELECT result.game_character_id INTO v_role_b FROM public.create_game_character(
    v_admin, '40000000-0000-4000-8000-00005636a102', 563661002, 'The Curator') AS result;

  -- Only administrators.
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_a;
  BEGIN
    PERFORM public.api_create_character_for_game_character(
      v_editor, '41000000-0000-4000-8000-00005636a101', v_role_a, v_updated_at, NULL);
    RAISE EXCEPTION 'non-admin created a character through the API function';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Create and link, recorded as made through the API.
  v_first := public.api_create_character_for_game_character(
    v_admin, '42000000-0000-4000-8000-00005636a101', v_role_a, v_updated_at, NULL);
  v_character := (v_first ->> 'character_id')::UUID;
  IF v_character IS NULL OR (v_first ->> 'created')::BOOLEAN IS NOT TRUE
     OR v_first ->> 'name' <> 'The Curator' THEN
    RAISE EXCEPTION 'API create and link returned an invalid result: %', v_first;
  END IF;
  SELECT count(*) INTO v_count FROM public.audit_logs AS audit
  WHERE audit.request_id = '42000000-0000-4000-8000-00005636a101'
    AND audit.action = 'create_character_link'
    AND audit.metadata ->> 'origin' = 'api';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'the API create was not audited with the api origin';
  END IF;

  -- A retry with the same request id carries the role's newer version and still replays.
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_a;
  v_retry := public.api_create_character_for_game_character(
    v_admin, '42000000-0000-4000-8000-00005636a101', v_role_a, v_updated_at, NULL);
  IF v_retry IS DISTINCT FROM v_first THEN
    RAISE EXCEPTION 'API create retry did not return the original result';
  END IF;
  SELECT count(*) INTO v_count FROM public.characters;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'the retry created another character';
  END IF;

  -- The same request id for another role is still refused.
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_b;
  BEGIN
    PERFORM public.api_create_character_for_game_character(
      v_admin, '42000000-0000-4000-8000-00005636a101', v_role_b, v_updated_at, NULL);
    RAISE EXCEPTION 'a request id was reused for another role';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- Link the second role to the same character, retry, then unlink.
  v_first := public.api_set_game_character_character(
    v_admin, '43000000-0000-4000-8000-00005636a101', v_role_b, v_updated_at, v_character);
  IF (v_first ->> 'character_id')::UUID IS DISTINCT FROM v_character OR (v_first ->> 'created')::BOOLEAN THEN
    RAISE EXCEPTION 'API link returned an invalid result: %', v_first;
  END IF;
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_b;
  v_retry := public.api_set_game_character_character(
    v_admin, '43000000-0000-4000-8000-00005636a101', v_role_b, v_updated_at, v_character);
  IF v_retry IS DISTINCT FROM v_first THEN
    RAISE EXCEPTION 'API link retry did not return the original result';
  END IF;
  SELECT count(*) INTO v_count FROM public.audit_logs AS audit
  WHERE audit.entity_id = v_role_b::TEXT AND audit.action = 'link_character';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'the link retry wrote another audit row';
  END IF;

  v_first := public.api_set_game_character_character(
    v_admin, '43000000-0000-4000-8000-00005636a102', v_role_b, v_updated_at, NULL);
  IF v_first ->> 'character_id' IS NOT NULL THEN
    RAISE EXCEPTION 'API unlink left the link: %', v_first;
  END IF;

  -- A stale version is a conflict.
  BEGIN
    PERFORM public.api_set_game_character_character(
      v_admin, '43000000-0000-4000-8000-00005636a103', v_role_b, v_updated_at, v_character);
    RAISE EXCEPTION 'a stale API link unexpectedly succeeded';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;
END;
$$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
BEGIN
  BEGIN
    PERFORM public.api_set_game_character_character(
      '00000000-0000-0000-0000-00005636a103', gen_random_uuid(), gen_random_uuid(), now(), NULL);
    RAISE EXCEPTION 'authenticated executed an API link function';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
RESET ROLE;

ROLLBACK;
