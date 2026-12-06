-- Run in a disposable local database after the show characters migration.
-- The transaction leaves no fixtures behind.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

INSERT INTO auth.users (id, raw_app_meta_data) VALUES
  ('00000000-0000-0000-0000-00005636a303', '{"role":"admin"}'::JSONB),
  ('00000000-0000-0000-0000-00005636a304', '{"role":"editor"}'::JSONB);
INSERT INTO public.characters (id, name, created_by, updated_by) VALUES
  ('00000000-0000-4000-8000-00005636a301', 'Ratchet', '00000000-0000-0000-0000-00005636a303',
   '00000000-0000-0000-0000-00005636a303'),
  ('00000000-0000-4000-8000-00005636a302', 'Clank', '00000000-0000-0000-0000-00005636a303',
   '00000000-0000-0000-0000-00005636a303');
INSERT INTO public.media (kind, content_id) VALUES ('tv', 563673001);
INSERT INTO public.dubbing_projects (media_id, language)
  SELECT id, 'fr-FR' FROM public.media WHERE kind = 'tv' AND content_id = 563673001;
INSERT INTO public.work (dubbing_project_id, character_label_id, actor_id)
  SELECT id, private.resolve_work_character_label(id, 'Ratchet'), 19506 FROM public.dubbing_projects
  WHERE media_id = (SELECT id FROM public.media WHERE kind = 'tv' AND content_id = 563673001);

SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_admin UUID := '00000000-0000-0000-0000-00005636a303';
  v_editor UUID := '00000000-0000-0000-0000-00005636a304';
  v_ratchet UUID := '00000000-0000-4000-8000-00005636a301';
  v_clank UUID := '00000000-0000-4000-8000-00005636a302';
  v_works_before JSONB;
  v_role JSONB;
  v_retry JSONB;
  v_other JSONB;
  v_named JSONB;
  v_linked JSONB;
  v_moved JSONB;
  v_unlinked JSONB;
  v_created JSONB;
  v_referenced JSONB;
  v_role_id UUID;
BEGIN
  SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(work) ORDER BY work.id) INTO v_works_before
  FROM public.work AS work WHERE work.actor_id = 19506;

  -- Only administrators.
  BEGIN
    PERFORM public.api_create_show_character(
      v_editor, '4a000000-0000-4000-8000-00005636a301', 563673001, 'Ratchet', '5256c8c219c2956ff604858a');
    RAISE EXCEPTION 'non-admin created a show character';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Create a role for a cast entry; a retry replays it; the same cast entry returns the same role.
  v_role := public.api_create_show_character(
    v_admin, '4a000000-0000-4000-8000-00005636a302', 563673001, '  Ratchet ', '5256c8c219c2956ff604858a');
  IF v_role ->> 'created' IS DISTINCT FROM 'true' OR v_role ->> 'name' IS DISTINCT FROM 'Ratchet'
     OR (v_role ->> 'tmdb_credit_id') IS DISTINCT FROM '5256c8c219c2956ff604858a' OR v_role -> 'character_id' IS DISTINCT FROM 'null'::JSONB THEN
    RAISE EXCEPTION 'unexpected role: %', v_role;
  END IF;
  v_role_id := (v_role ->> 'show_character_id')::UUID;
  v_retry := public.api_create_show_character(
    v_admin, '4a000000-0000-4000-8000-00005636a302', 563673001, 'Ratchet', '5256c8c219c2956ff604858a');
  IF v_retry IS DISTINCT FROM v_role THEN
    RAISE EXCEPTION 'retry returned %, expected %', v_retry, v_role;
  END IF;
  v_other := public.api_create_show_character(
    v_admin, '4a000000-0000-4000-8000-00005636a303', 563673001, 'Other name', '5256c8c219c2956ff604858a');
  IF v_other ->> 'created' IS DISTINCT FROM 'false' OR (v_other ->> 'show_character_id')::UUID IS DISTINCT FROM v_role_id THEN
    RAISE EXCEPTION 'a cast entry got a second role: %', v_other;
  END IF;
  -- Without a cast entry, the same name returns the same role.
  v_named := public.api_create_show_character(
    v_admin, '4a000000-0000-4000-8000-00005636a304', 563673001, 'Clank', NULL);
  IF v_named ->> 'created' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'no role for Clank: %', v_named; END IF;
  IF public.api_create_show_character(
       v_admin, '4a000000-0000-4000-8000-00005636a305', 563673001, 'CLANK', NULL) ->> 'created' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'the same name created a second role';
  END IF;
  -- A request id cannot be reused for another operation.
  BEGIN
    PERFORM public.api_create_show_character(
      v_admin, '4a000000-0000-4000-8000-00005636a302', 563673001, 'Ratchet', '5256c8c219c2956ff604858b');
    RAISE EXCEPTION 'request id reused for another cast entry';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.api_create_show_character(
      v_admin, '4a000000-0000-4000-8000-00005636a306', 563662999, 'Nobody', NULL);
    RAISE EXCEPTION 'created a role for a show that does not exist';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;

  -- Registering the same castless name under another key returns the role that exists.
  IF public.api_create_show_character(
       v_admin, '4a000000-0000-4000-8000-00005636a307', 563673001, 'CLANK', NULL) ->> 'show_character_id'
     IS DISTINCT FROM v_named ->> 'show_character_id' THEN
    RAISE EXCEPTION 'a castless name registered a second role';
  END IF;

  -- Link, replay, refuse the same link, move, unlink.
  v_linked := public.api_set_show_character_character(
    v_admin, '4b000000-0000-4000-8000-00005636a301', v_role_id, (v_role ->> 'updated_at')::TIMESTAMPTZ, v_ratchet);
  IF v_linked ->> 'character_id' IS DISTINCT FROM v_ratchet::TEXT THEN RAISE EXCEPTION 'not linked: %', v_linked; END IF;
  IF public.api_set_show_character_character(
       v_admin, '4b000000-0000-4000-8000-00005636a301', v_role_id, (v_role ->> 'updated_at')::TIMESTAMPTZ, v_ratchet)
     IS DISTINCT FROM v_linked THEN
    RAISE EXCEPTION 'link retry did not replay';
  END IF;
  BEGIN
    PERFORM public.api_set_show_character_character(
      v_admin, '4b000000-0000-4000-8000-00005636a302', v_role_id, (v_linked ->> 'updated_at')::TIMESTAMPTZ, v_ratchet);
    RAISE EXCEPTION 'the same link was accepted twice';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.api_set_show_character_character(
      v_admin, '4b000000-0000-4000-8000-00005636a303', v_role_id, (v_role ->> 'updated_at')::TIMESTAMPTZ, v_clank);
    RAISE EXCEPTION 'a stale version was accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;
  BEGIN
    PERFORM public.api_set_show_character_character(
      v_admin, '4b000000-0000-4000-8000-00005636a304', v_role_id, (v_linked ->> 'updated_at')::TIMESTAMPTZ,
      '00000000-0000-4000-8000-00005636a3ff');
    RAISE EXCEPTION 'linked a character that does not exist';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  v_moved := public.api_set_show_character_character(
    v_admin, '4b000000-0000-4000-8000-00005636a305', v_role_id, (v_linked ->> 'updated_at')::TIMESTAMPTZ, v_clank);
  IF v_moved ->> 'character_id' IS DISTINCT FROM v_clank::TEXT THEN RAISE EXCEPTION 'not moved: %', v_moved; END IF;
  v_unlinked := public.api_set_show_character_character(
    v_admin, '4b000000-0000-4000-8000-00005636a306', v_role_id, (v_moved ->> 'updated_at')::TIMESTAMPTZ, NULL);
  IF v_unlinked -> 'character_id' IS DISTINCT FROM 'null'::JSONB THEN RAISE EXCEPTION 'not unlinked: %', v_unlinked; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.audit_logs AS audit
    WHERE audit.entity_type = 'show_character' AND audit.entity_id = v_role_id::TEXT
      AND audit.action = 'unlink_character' AND audit.metadata ->> 'source' = 'api_set_show_character_character'
  ) THEN
    RAISE EXCEPTION 'the unlink was not audited';
  END IF;

  -- Create a character and link it; refused when already linked.
  v_created := public.api_create_character_for_show_character(
    v_admin, '46000000-0000-4000-8000-00005636a301', v_role_id, (v_unlinked ->> 'updated_at')::TIMESTAMPTZ, 'Ratchet (VF)');
  IF v_created ->> 'created' <> 'true' OR v_created -> 'character_id' = 'null'::JSONB
     OR NOT EXISTS (SELECT 1 FROM public.characters WHERE id = (v_created ->> 'character_id')::UUID
                    AND name = 'Ratchet (VF)') THEN
    RAISE EXCEPTION 'no character was created: %', v_created;
  END IF;
  BEGIN
    PERFORM public.api_create_character_for_show_character(
      v_admin, '46000000-0000-4000-8000-00005636a302', v_role_id, (v_created ->> 'updated_at')::TIMESTAMPTZ, NULL);
    RAISE EXCEPTION 'created a character for a linked role';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;

  -- References: set and clear, validated, one role per cast entry.
  v_referenced := public.api_update_show_character_references(
    v_admin, '47000000-0000-4000-8000-00005636a301', v_role_id, (v_created ->> 'updated_at')::TIMESTAMPTZ,
    '{"wikidata_qid":"Q1234","tmdb_credit_id":null}'::JSONB);
  IF v_referenced ->> 'wikidata_qid' IS DISTINCT FROM 'Q1234' OR v_referenced -> 'tmdb_credit_id' IS DISTINCT FROM 'null'::JSONB THEN
    RAISE EXCEPTION 'references not updated: %', v_referenced;
  END IF;
  BEGIN
    PERFORM public.api_update_show_character_references(
      v_admin, '47000000-0000-4000-8000-00005636a302', v_role_id, (v_referenced ->> 'updated_at')::TIMESTAMPTZ,
      '{"wikidata_qid":"nope"}'::JSONB);
    RAISE EXCEPTION 'an invalid reference was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  -- The first assignment succeeds; only the second one, for the same credit, is refused.
  v_referenced := public.api_update_show_character_references(
    v_admin, '47000000-0000-4000-8000-00005636a303', (v_named ->> 'show_character_id')::UUID,
    (v_named ->> 'updated_at')::TIMESTAMPTZ, '{"tmdb_credit_id":"5256c8c219c2956ff604858a"}'::JSONB);
  IF v_referenced ->> 'tmdb_credit_id' IS DISTINCT FROM '5256c8c219c2956ff604858a' THEN
    RAISE EXCEPTION 'the credit was not assigned: %', v_referenced;
  END IF;
  BEGIN
    PERFORM public.api_update_show_character_references(
      v_admin, '47000000-0000-4000-8000-00005636a304', v_role_id,
      (SELECT role.updated_at FROM public.show_characters AS role WHERE role.id = v_role_id),
      '{"tmdb_credit_id":"5256c8c219c2956ff604858a"}'::JSONB);
    RAISE EXCEPTION 'two roles got the same cast entry';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  IF (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(work) ORDER BY work.id) FROM public.work AS work
      WHERE work.actor_id = 19506) IS DISTINCT FROM v_works_before THEN
    RAISE EXCEPTION 'a credit was changed';
  END IF;
END;
$$;

ROLLBACK;
