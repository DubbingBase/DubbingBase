-- Run in a disposable local database after the character identity migration.
-- The transaction leaves no fixtures behind.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

INSERT INTO auth.users (id, raw_app_meta_data) VALUES
  ('00000000-0000-0000-0000-000056365103', '{"role":"admin"}'::JSONB),
  ('00000000-0000-0000-0000-000056365104', '{"role":"editor"}'::JSONB);

INSERT INTO public.voice_actors (id, firstname, lastname)
VALUES (563651031, 'Character Identity', 'Fixture');

SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_admin UUID := '00000000-0000-0000-0000-000056365103';
  v_editor UUID := '00000000-0000-0000-0000-000056365104';
  v_game BIGINT := 563651001;
  v_other_game BIGINT := 563651002;
  v_role_a UUID;
  v_role_b UUID;
  v_role_unused UUID;
  v_role_other_game UUID;
  v_character_id UUID;
  v_second_character_id UUID;
  v_retry_character_id UUID;
  v_audit_id UUID;
  v_retry_audit_id UUID;
  v_replayed BOOLEAN;
  v_updated_at TIMESTAMPTZ;
  v_stale_updated_at TIMESTAMPTZ;
  v_project_id BIGINT;
  v_work_before BIGINT;
  v_count INTEGER;
  v_before_audit JSONB;
BEGIN
  -- Roles: two credited variants of one character, one with no credits, and one in another game.
  SELECT result.game_character_id INTO v_role_a FROM public.create_game_character(
    v_admin, '20000000-0000-4000-8000-000056365101', v_game, 'Bruce Wayne') AS result;
  SELECT result.game_character_id INTO v_role_b FROM public.create_game_character(
    v_admin, '20000000-0000-4000-8000-000056365102', v_game, 'Bruce Wayne (young)') AS result;
  SELECT result.game_character_id INTO v_role_unused FROM public.create_game_character(
    v_admin, '20000000-0000-4000-8000-000056365103', v_game, 'Guard') AS result;
  SELECT result.game_character_id INTO v_role_other_game FROM public.create_game_character(
    v_admin, '20000000-0000-4000-8000-000056365104', v_other_game, 'Bruce Wayne') AS result;

  SELECT result.project_id INTO v_project_id
  FROM public.save_dubbing_project_editor(
    v_admin,
    '20000000-0000-4000-8000-000056365105',
    NULL,
    NULL,
    jsonb_build_object('content_id', v_game, 'content_type', 'video_game', 'language', 'fr-FR',
      'studio_id', NULL, 'status', 'draft'),
    '[]'::JSONB,
    jsonb_build_array(
      jsonb_build_object('game_character_id', v_role_a, 'character_name', 'Bruce Wayne',
        'voice_actor_id', 563651031, 'performance', 'dialogues'),
      jsonb_build_object('game_character_id', v_role_b, 'character_name', 'Bruce Wayne (young)',
        'voice_actor_id', 563651031, 'performance', 'dialogues'))
  ) AS result;
  SELECT count(*) INTO v_work_before FROM public.work AS work WHERE work.dubbing_project_id = v_project_id;
  IF v_work_before <> 2 THEN
    RAISE EXCEPTION 'fixture credits were not created';
  END IF;

  -- Only administrators write identities.
  BEGIN
    PERFORM * FROM public.create_character_for_game_character(
      v_editor, '21000000-0000-4000-8000-000056365101', v_role_a,
      (SELECT role.updated_at FROM public.game_characters AS role WHERE role.id = v_role_a), NULL);
    RAISE EXCEPTION 'non-admin created a character';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM * FROM public.set_game_character_character(
      v_editor, '21000000-0000-4000-8000-000056365102', v_role_a,
      (SELECT role.updated_at FROM public.game_characters AS role WHERE role.id = v_role_a), NULL);
    RAISE EXCEPTION 'non-admin changed a link';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM * FROM public.update_character_names(
      v_editor, '21000000-0000-4000-8000-000056365103', gen_random_uuid(), now(), 'x', NULL);
    RAISE EXCEPTION 'non-admin edited a character';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Atomic create + link; the name defaults to the role name.
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_a;
  SELECT result.character_id, result.audit_log_id, result.replayed
  INTO v_character_id, v_audit_id, v_replayed
  FROM public.create_character_for_game_character(
    v_admin, '22000000-0000-4000-8000-000056365101', v_role_a, v_updated_at, NULL) AS result;
  IF v_character_id IS NULL OR v_replayed THEN
    RAISE EXCEPTION 'create and link returned an invalid result';
  END IF;
  SELECT count(*) INTO v_count FROM public.characters AS character
  JOIN public.game_characters AS role ON role.character_id = character.id
  WHERE character.id = v_character_id AND role.id = v_role_a
    AND character.name = 'Bruce Wayne' AND character.localized_names = '{}'::JSONB
    AND character.created_by = v_admin;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'character was not created linked, with the role name and provenance';
  END IF;
  SELECT count(*) INTO v_count FROM public.audit_logs AS audit
  WHERE audit.id = v_audit_id AND audit.user_id = v_admin AND audit.entity_type = 'game_character'
    AND audit.entity_id = v_role_a::TEXT AND audit.action = 'create_character_link'
    AND audit.request_id = '22000000-0000-4000-8000-000056365101'
    AND audit.request_fingerprint IS NOT NULL
    AND audit.changed_fields @> ARRAY['character_id']::TEXT[]
    AND audit.previous_value ->> 'character_id' IS NULL
    AND audit.new_value ->> 'character_id' = v_character_id::TEXT
    AND audit.metadata -> 'created_character' ->> 'id' = v_character_id::TEXT;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'create and link audit lacks actor, request, snapshots or created character';
  END IF;

  -- An identical retry replays; reusing the request id for another operation is refused.
  SELECT result.character_id, result.audit_log_id, result.replayed
  INTO v_retry_character_id, v_retry_audit_id, v_replayed
  FROM public.create_character_for_game_character(
    v_admin, '22000000-0000-4000-8000-000056365101', v_role_a, v_updated_at, NULL) AS result;
  IF v_retry_character_id IS DISTINCT FROM v_character_id OR v_retry_audit_id IS DISTINCT FROM v_audit_id
     OR NOT v_replayed THEN
    RAISE EXCEPTION 'identical create retry did not replay';
  END IF;
  SELECT count(*) INTO v_count FROM public.characters;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'retry created an extra character';
  END IF;
  BEGIN
    PERFORM * FROM public.create_character_for_game_character(
      v_admin, '22000000-0000-4000-8000-000056365101', v_role_b, v_updated_at, NULL);
    RAISE EXCEPTION 'request id was reused for another role';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- A stale expected version and an already linked role are conflicts that create nothing.
  v_stale_updated_at := v_updated_at;
  BEGIN
    PERFORM * FROM public.create_character_for_game_character(
      v_admin, '22000000-0000-4000-8000-000056365102', v_role_a, v_stale_updated_at, NULL);
    RAISE EXCEPTION 'stale create unexpectedly succeeded';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_a;
  BEGIN
    PERFORM * FROM public.create_character_for_game_character(
      v_admin, '22000000-0000-4000-8000-000056365103', v_role_a, v_updated_at, NULL);
    RAISE EXCEPTION 'an already linked role got a second character';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;
  SELECT count(*) INTO v_count FROM public.characters;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'a rejected create left a character row behind';
  END IF;

  -- A second variant in the same game, and a role in another game, link to the same character.
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_b;
  PERFORM * FROM public.set_game_character_character(
    v_admin, '23000000-0000-4000-8000-000056365101', v_role_b, v_updated_at, v_character_id);
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_other_game;
  PERFORM * FROM public.set_game_character_character(
    v_admin, '23000000-0000-4000-8000-000056365102', v_role_other_game, v_updated_at, v_character_id);
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_unused;
  PERFORM * FROM public.set_game_character_character(
    v_admin, '23000000-0000-4000-8000-000056365103', v_role_unused, v_updated_at, v_character_id);
  SELECT count(*) INTO v_count FROM public.game_characters AS role WHERE role.character_id = v_character_id;
  IF v_count <> 4 THEN
    RAISE EXCEPTION 'several roles, variants and a zero-credit role did not share one character';
  END IF;

  -- Linking never touches credits.
  SELECT count(*) INTO v_count FROM public.work AS work
  WHERE work.dubbing_project_id = v_project_id AND work.game_character_id IN (v_role_a, v_role_b);
  IF v_count <> v_work_before THEN
    RAISE EXCEPTION 'linking changed credits';
  END IF;

  -- Rejections: a no-op link, a missing character, a stale version.
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_b;
  BEGIN
    PERFORM * FROM public.set_game_character_character(
      v_admin, '23000000-0000-4000-8000-000056365104', v_role_b, v_updated_at, v_character_id);
    RAISE EXCEPTION 'a no-op link unexpectedly succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM * FROM public.set_game_character_character(
      v_admin, '23000000-0000-4000-8000-000056365105', v_role_b, v_updated_at, gen_random_uuid());
    RAISE EXCEPTION 'a link to a missing character unexpectedly succeeded';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    PERFORM * FROM public.set_game_character_character(
      v_admin, '23000000-0000-4000-8000-000056365106', v_role_b, v_updated_at - interval '1 second', NULL);
    RAISE EXCEPTION 'a stale unlink unexpectedly succeeded';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;

  -- Move a role to another character (display names may repeat), then unlink it; its credit stays.
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_unused;
  PERFORM * FROM public.set_game_character_character(
    v_admin, '24000000-0000-4000-8000-000056365102', v_role_unused, v_updated_at, NULL);
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_unused;
  SELECT result.character_id, result.audit_log_id INTO v_second_character_id, v_audit_id
  FROM public.create_character_for_game_character(
    v_admin, '24000000-0000-4000-8000-000056365103', v_role_unused, v_updated_at, 'Bruce Wayne') AS result;
  IF v_second_character_id IS NULL OR v_second_character_id = v_character_id THEN
    RAISE EXCEPTION 'a same-named character was merged by name';
  END IF;
  SELECT role.updated_at INTO v_updated_at FROM public.game_characters AS role WHERE role.id = v_role_unused;
  PERFORM * FROM public.set_game_character_character(
    v_admin, '24000000-0000-4000-8000-000056365104', v_role_unused, v_updated_at, v_character_id);
  SELECT count(*) INTO v_count FROM public.audit_logs AS audit
  WHERE audit.entity_id = v_role_unused::TEXT AND audit.action IN ('link_character', 'unlink_character');
  IF v_count <> 3 OR NOT EXISTS (
    SELECT 1 FROM public.audit_logs AS audit
    WHERE audit.entity_id = v_role_unused::TEXT AND audit.action = 'unlink_character'
      AND audit.previous_value ->> 'character_id' = v_character_id::TEXT
      AND audit.new_value ->> 'character_id' IS NULL
  ) THEN
    RAISE EXCEPTION 'link, unlink and move were not all audited';
  END IF;

  -- A retry of the last link replays, even though the role has not changed since.
  SELECT result.replayed INTO v_replayed FROM public.set_game_character_character(
    v_admin, '24000000-0000-4000-8000-000056365104', v_role_unused, v_updated_at, v_character_id) AS result;
  IF v_replayed IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'an identical link retry did not replay';
  END IF;
END;
$$;
RESET ROLE;

-- Names and localized labels.
SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_admin UUID := '00000000-0000-0000-0000-000056365103';
  v_character_id UUID;
  v_updated_at TIMESTAMPTZ;
  v_new_updated_at TIMESTAMPTZ;
  v_audit_id UUID;
  v_replayed BOOLEAN;
  v_count INTEGER;
BEGIN
  SELECT character.id, character.updated_at INTO v_character_id, v_updated_at
  FROM public.characters AS character ORDER BY character.created_at LIMIT 1;

  SELECT result.updated_at, result.audit_log_id INTO v_new_updated_at, v_audit_id
  FROM public.update_character_names(
    v_admin, '25000000-0000-4000-8000-000056365101', v_character_id, v_updated_at,
    '  Batman  ', '{"fr":"Bruce Wayne (FR)","pt-BR":"Batman"}'::JSONB) AS result;
  SELECT count(*) INTO v_count FROM public.characters AS character
  WHERE character.id = v_character_id AND character.name = 'Batman'
    AND character.localized_names ->> 'fr' = 'Bruce Wayne (FR)' AND character.updated_by = v_admin;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'character names were not stored normalized';
  END IF;
  SELECT result.replayed INTO v_replayed FROM public.update_character_names(
    v_admin, '25000000-0000-4000-8000-000056365101', v_character_id, v_updated_at,
    '  Batman  ', '{"fr":"Bruce Wayne (FR)","pt-BR":"Batman"}'::JSONB) AS result;
  IF NOT v_replayed THEN
    RAISE EXCEPTION 'identical name update did not replay';
  END IF;
  SELECT count(*) INTO v_count FROM public.audit_logs AS audit
  WHERE audit.id = v_audit_id AND audit.entity_type = 'character' AND audit.action = 'update'
    AND audit.changed_fields @> ARRAY['name', 'localized_names']::TEXT[]
    AND audit.previous_value ->> 'name' = 'Bruce Wayne' AND audit.new_value ->> 'name' = 'Batman';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'name update audit is incomplete';
  END IF;

  BEGIN
    PERFORM * FROM public.update_character_names(
      v_admin, '25000000-0000-4000-8000-000056365102', v_character_id, v_updated_at, 'Late', NULL);
    RAISE EXCEPTION 'stale name update unexpectedly succeeded';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;
  BEGIN
    PERFORM * FROM public.update_character_names(
      v_admin, '25000000-0000-4000-8000-000056365103', v_character_id, v_new_updated_at,
      NULL, '{"Not A Locale":"x"}'::JSONB);
    RAISE EXCEPTION 'invalid locale key unexpectedly accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM * FROM public.update_character_names(
      v_admin, '25000000-0000-4000-8000-000056365104', v_character_id, v_new_updated_at,
      NULL, '{"fr":""}'::JSONB);
    RAISE EXCEPTION 'empty label unexpectedly accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM * FROM public.update_character_names(
      v_admin, '25000000-0000-4000-8000-000056365105', v_character_id, v_new_updated_at, NULL, NULL);
    RAISE EXCEPTION 'empty update unexpectedly accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- No direct writes, even for the service role.
  BEGIN
    INSERT INTO public.characters (name, created_by, updated_by) VALUES ('Bypass', v_admin, v_admin);
    RAISE EXCEPTION 'service_role wrote a character without its audit RPC';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.game_characters SET character_id = NULL;
    RAISE EXCEPTION 'service_role changed a link without its audit RPC';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
RESET ROLE;

-- A reference-update retry still replays on a row that now carries a character link. The pre-migration
-- audit shape (no character_id key) is covered by the migration rehearsal, since audit history is immutable.
SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_admin UUID := '00000000-0000-0000-0000-000056365103';
  v_role UUID;
  v_updated_at TIMESTAMPTZ;
  v_replayed BOOLEAN;
BEGIN
  SELECT role.id, role.updated_at INTO v_role, v_updated_at
  FROM public.game_characters AS role WHERE role.name = 'Guard';
  PERFORM * FROM public.update_game_character_references(
    v_admin, '26000000-0000-4000-8000-000056365101', v_role, v_updated_at,
    '{"wikidata_qid":"Q56365"}'::JSONB);
  SELECT result.replayed INTO v_replayed FROM public.update_game_character_references(
    v_admin, '26000000-0000-4000-8000-000056365101', v_role, v_updated_at,
    '{"wikidata_qid":"Q56365"}'::JSONB) AS result;
  IF NOT v_replayed THEN
    RAISE EXCEPTION 'a reference update retry did not replay';
  END IF;
END;
$$;
RESET ROLE;

-- Restricted deletion, public reads, and no execute grants for browser roles.
DO $$
BEGIN
  BEGIN
    DELETE FROM public.characters AS character
    WHERE EXISTS (SELECT 1 FROM public.game_characters AS role WHERE role.character_id = character.id);
    RAISE EXCEPTION 'a character in use was deleted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END;
$$;

SET LOCAL ROLE anon;
DO $$
DECLARE
  v_count INTEGER;
BEGIN
  SELECT count(*) INTO v_count FROM public.characters;
  IF v_count < 2 THEN
    RAISE EXCEPTION 'public character reads failed';
  END IF;
  BEGIN
    PERFORM * FROM public.set_game_character_character(
      '00000000-0000-0000-0000-000056365103', gen_random_uuid(), gen_random_uuid(), now(), NULL);
    RAISE EXCEPTION 'anon executed a link function';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
BEGIN
  BEGIN
    PERFORM * FROM public.create_character_for_game_character(
      '00000000-0000-0000-0000-000056365103', gen_random_uuid(), gen_random_uuid(), now(), NULL);
    RAISE EXCEPTION 'authenticated executed a create function';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.characters (name, created_by, updated_by)
    VALUES ('Bypass', '00000000-0000-0000-0000-000056365103', '00000000-0000-0000-0000-000056365103');
    RAISE EXCEPTION 'authenticated wrote a character directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
RESET ROLE;

ROLLBACK;
