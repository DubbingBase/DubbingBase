-- Run against isolated local Supabase after the show character editor migration.
-- The transaction leaves no fixtures behind.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

INSERT INTO auth.users (id, raw_app_meta_data) VALUES
  ('00000000-0000-0000-0000-000000563821', '{"role":"admin"}'::JSONB),
  ('00000000-0000-0000-0000-000000563802', '{"role":"editor"}'::JSONB);
INSERT INTO public.voice_actors (id, firstname, lastname) VALUES
  (563811101, 'Editor', 'One'), (563811102, 'Editor', 'Two');
INSERT INTO public.media (kind, content_id) VALUES ('tv', 563811002), ('video_game', 563811003);

SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_admin UUID := '00000000-0000-0000-0000-000000563821';
  v_editor UUID := '00000000-0000-0000-0000-000000563802';
  v_request UUID := '1a000000-0000-4000-8000-000000563811';
  v_draft UUID := '2a000000-0000-4000-8000-000000563811';
  v_project JSONB := '{"content_id":563811001,"content_type":"tv","language":"fr-FR","studio_id":null,"status":"draft"}';
  v_drafts JSONB := jsonb_build_object(v_draft::TEXT, jsonb_build_object('name', 'Draft Role', 'tmdb_credit_id', '5256c8c219c2956ff604858a'));
  v_cast JSONB := jsonb_build_array(
    jsonb_build_object('show_character_id', v_draft, 'character_name', 'Draft Role', 'voice_actor_id', 563811101, 'actor_id', 19506)
  );
  v_saved RECORD;
  v_retry RECORD;
  v_again RECORD;
  v_role UUID;
  v_other_role UUID;
  v_game_role UUID;
  v_work public.work%ROWTYPE;
  v_media BIGINT;
BEGIN
  IF has_function_privilege('anon', 'public.save_dubbing_project_editor_with_show_characters(uuid, uuid, bigint, timestamp, jsonb, jsonb, jsonb, jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.save_dubbing_project_editor_with_show_characters(uuid, uuid, bigint, timestamp, jsonb, jsonb, jsonb, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'A browser role can call the show character save RPC';
  END IF;

  BEGIN
    PERFORM public.save_dubbing_project_editor_with_show_characters(
      v_editor, v_request, NULL, NULL, v_project, '[]', v_cast, v_drafts);
    RAISE EXCEPTION 'A non-admin actor saved draft show characters';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM public.save_dubbing_project_editor_with_show_characters(
      v_admin, v_request, NULL, NULL, v_project, '[]', '[]', v_drafts);
    RAISE EXCEPTION 'An unassigned draft was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  BEGIN
    PERFORM public.save_dubbing_project_editor_with_show_characters(
      v_admin, v_request, NULL, NULL, '{"content_id":563811001,"content_type":"video_game","language":"fr-FR","studio_id":null,"status":"draft"}',
      '[]', v_cast, v_drafts);
    RAISE EXCEPTION 'Draft show characters were accepted for a game';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- A failed save leaves no role, project or audit entry behind.
  BEGIN
    PERFORM public.save_dubbing_project_editor_with_show_characters(
      v_admin, v_request, NULL, NULL, v_project, '[]',
      jsonb_set(v_cast, '{0,voice_actor_id}', '563811199'), v_drafts);
    RAISE EXCEPTION 'A cast with a missing voice actor was saved';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.show_characters AS role JOIN public.media AS media ON media.id = role.media_id
             WHERE media.content_id = 563811001)
     OR EXISTS (SELECT 1 FROM public.audit_logs WHERE user_id = v_admin) THEN
    RAISE EXCEPTION 'A rejected save left a role or an audit entry behind';
  END IF;

  -- The save registers the role (with its TMDB cast entry) and links the credit to it.
  SELECT * INTO STRICT v_saved FROM public.save_dubbing_project_editor_with_show_characters(
    v_admin, v_request, NULL, NULL, v_project, '[]', v_cast, v_drafts);
  SELECT role.id INTO STRICT v_role FROM public.show_characters AS role
  JOIN public.media AS media ON media.id = role.media_id
  WHERE media.content_id = 563811001 AND role.tmdb_credit_id = '5256c8c219c2956ff604858a' AND role.name = 'Draft Role';
  IF v_saved.replayed
     OR (SELECT count(*) FROM public.work
         WHERE dubbing_project_id = v_saved.project_id AND show_character_id = v_role) <> 1 THEN
    RAISE EXCEPTION 'The credit was not linked to the role registered by the save';
  END IF;

  -- A retry replays; it does not duplicate the role or the save.
  SELECT * INTO STRICT v_retry FROM public.save_dubbing_project_editor_with_show_characters(
    v_admin, v_request, NULL, NULL, v_project, '[]', v_cast, v_drafts);
  IF NOT v_retry.replayed OR v_retry.audit_log_id IS DISTINCT FROM v_saved.audit_log_id
     OR (SELECT count(*) FROM public.show_characters AS role JOIN public.media AS media ON media.id = role.media_id
         WHERE media.content_id = 563811001) <> 1 THEN
    RAISE EXCEPTION 'A retry duplicated the save or the role';
  END IF;

  -- A second draft for the same TMDB cast entry reuses the role (one role per cast entry).
  SELECT * INTO STRICT v_again FROM public.save_dubbing_project_editor_with_show_characters(
    v_admin, '1a000000-0000-4000-8000-000000563802', v_saved.project_id, v_saved.updated_at, v_project, '[]',
    (SELECT jsonb_build_array(
        jsonb_build_object('id', work.id, 'expected_updated_at', work.updated_at,
          'expected', jsonb_build_object('actor_id', work.actor_id, 'character_name', work.character_name,
            'voice_actor_id', work.voice_actor_id, 'performance', work.performance, 'note', work.note,
            'highlight', work.highlight, 'status', work.status),
          'note', 'edited'),
        jsonb_build_object('show_character_id', '3a000000-0000-4000-8000-000000563811', 'character_name', 'Draft Role',
          'voice_actor_id', 563811102))
     FROM public.work AS work WHERE work.dubbing_project_id = v_saved.project_id),
    jsonb_build_object('3a000000-0000-4000-8000-000000563811',
      jsonb_build_object('name', 'Draft Role', 'tmdb_credit_id', '5256c8c219c2956ff604858a')));
  IF (SELECT count(*) FROM public.work WHERE dubbing_project_id = v_saved.project_id AND show_character_id = v_role) <> 2
     OR (SELECT count(*) FROM public.show_characters AS role JOIN public.media AS media ON media.id = role.media_id
         WHERE media.content_id = 563811001) <> 1 THEN
    RAISE EXCEPTION 'The same cast entry became two roles';
  END IF;

  -- An editor that does not know show roles keeps saving rows that have one, and the row keeps its role.
  SELECT * INTO v_work FROM public.work
  WHERE dubbing_project_id = v_saved.project_id AND voice_actor_id = 563811101;
  PERFORM public.save_dubbing_project_editor(
    v_admin, '1a000000-0000-4000-8000-000000563803', v_saved.project_id,
    (SELECT updated_at FROM public.dubbing_projects WHERE id = v_saved.project_id), v_project, '[]',
    jsonb_build_array(jsonb_build_object('id', v_work.id, 'expected_updated_at', v_work.updated_at,
      'expected', jsonb_build_object('actor_id', v_work.actor_id, 'character_name', v_work.character_name,
        'voice_actor_id', v_work.voice_actor_id, 'performance', v_work.performance, 'note', v_work.note,
        'highlight', v_work.highlight, 'status', v_work.status),
      'note', 'saved without roles')));
  IF (SELECT show_character_id FROM public.work WHERE id = v_work.id) IS DISTINCT FROM v_role THEN
    RAISE EXCEPTION 'An editor that does not send roles removed the role';
  END IF;

  -- A stale role in `expected` is a conflict; the role can be cleared.
  SELECT * INTO v_work FROM public.work WHERE id = v_work.id;
  BEGIN
    PERFORM public.save_dubbing_project_editor(
      v_admin, '1a000000-0000-4000-8000-000000563804', v_saved.project_id,
      (SELECT updated_at FROM public.dubbing_projects WHERE id = v_saved.project_id), v_project, '[]',
      jsonb_build_array(jsonb_build_object('id', v_work.id, 'expected_updated_at', v_work.updated_at,
        'expected', jsonb_build_object('actor_id', v_work.actor_id, 'character_name', v_work.character_name,
          'voice_actor_id', v_work.voice_actor_id, 'performance', v_work.performance, 'note', v_work.note,
          'highlight', v_work.highlight, 'status', v_work.status, 'show_character_id', NULL),
        'note', 'stale')));
    RAISE EXCEPTION 'A stale role was not detected';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;
  PERFORM public.save_dubbing_project_editor(
    v_admin, '1a000000-0000-4000-8000-000000563805', v_saved.project_id,
    (SELECT updated_at FROM public.dubbing_projects WHERE id = v_saved.project_id), v_project, '[]',
    jsonb_build_array(jsonb_build_object('id', v_work.id, 'expected_updated_at', v_work.updated_at,
      'expected', jsonb_build_object('actor_id', v_work.actor_id, 'character_name', v_work.character_name,
        'voice_actor_id', v_work.voice_actor_id, 'performance', v_work.performance, 'note', v_work.note,
        'highlight', v_work.highlight, 'status', v_work.status, 'show_character_id', v_role),
      'show_character_id', NULL)));
  IF (SELECT show_character_id FROM public.work WHERE id = v_work.id) IS NOT NULL THEN
    RAISE EXCEPTION 'The role was not cleared';
  END IF;

  -- The film's roles identify the credits: one voice actor can voice two roles that are called the
  -- same, and cannot hold the same role twice under two names.
  DECLARE
    v_other_project JSONB := '{"content_id":563811005,"content_type":"tv","language":"fr-FR","studio_id":null,"status":"draft"}';
    v_two_roles RECORD;
  BEGIN
    SELECT * INTO STRICT v_two_roles FROM public.save_dubbing_project_editor_with_show_characters(
      v_admin, '1a000000-0000-4000-8000-000000563810', NULL, NULL, v_other_project, '[]',
      jsonb_build_array(
        jsonb_build_object('show_character_id', '3a000000-0000-4000-8000-000000563811', 'character_name', 'Guard', 'voice_actor_id', 563811101),
        jsonb_build_object('show_character_id', '3a000000-0000-4000-8000-000000563812', 'character_name', 'Guard', 'voice_actor_id', 563811101)),
      jsonb_build_object(
        '3a000000-0000-4000-8000-000000563811', jsonb_build_object('name', 'Guard', 'tmdb_credit_id', '5256c8c219c2956ff604858b'),
        '3a000000-0000-4000-8000-000000563812', jsonb_build_object('name', 'Guard', 'tmdb_credit_id', '5256c8c219c2956ff604858c')));
    IF (SELECT count(DISTINCT show_character_id) FROM public.work WHERE dubbing_project_id = v_two_roles.project_id) <> 2 THEN
      RAISE EXCEPTION 'two roles with the same name were saved as one';
    END IF;
    BEGIN
      PERFORM public.save_dubbing_project_editor_with_show_characters(
        v_admin, '1a000000-0000-4000-8000-000000563813', NULL, NULL,
        '{"content_id":563811006,"content_type":"tv","language":"fr-FR","studio_id":null,"status":"draft"}', '[]',
        jsonb_build_array(
          jsonb_build_object('show_character_id', '3a000000-0000-4000-8000-000000563814', 'character_name', 'Guard', 'voice_actor_id', 563811101),
          jsonb_build_object('show_character_id', '3a000000-0000-4000-8000-000000563814', 'character_name', 'Guard (voice)', 'voice_actor_id', 563811101)),
        jsonb_build_object('3a000000-0000-4000-8000-000000563814', jsonb_build_object('name', 'Guard', 'tmdb_credit_id', '5256c8c219c2956ff604858d')));
      RAISE EXCEPTION 'one voice actor saved the same role twice';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    RAISE EXCEPTION 'role checks done' USING ERRCODE = 'XX555';
  EXCEPTION WHEN SQLSTATE 'XX555' THEN NULL;
  END;

  -- A role of another show, a game role next to it, and a show role on a game are refused.
  v_other_role := (public.api_create_show_character(
    v_admin, '4c000000-0000-4000-8000-000000563811', 563811002, 'Elsewhere', NULL) ->> 'show_character_id')::UUID;
  BEGIN
    PERFORM public.save_dubbing_project_editor(
      v_admin, '1a000000-0000-4000-8000-000000563806', v_saved.project_id,
      (SELECT updated_at FROM public.dubbing_projects WHERE id = v_saved.project_id), v_project, '[]',
      jsonb_build_array(jsonb_build_object('show_character_id', v_other_role, 'character_name', 'X', 'voice_actor_id', 563811101)));
    RAISE EXCEPTION 'A role of another show was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.save_dubbing_project_editor(
      v_admin, '1a000000-0000-4000-8000-000000563807', v_saved.project_id,
      (SELECT updated_at FROM public.dubbing_projects WHERE id = v_saved.project_id), v_project, '[]',
      jsonb_build_array(jsonb_build_object('show_character_id', v_role, 'game_character_id', v_role,
        'character_name', 'X', 'voice_actor_id', 563811101)));
    RAISE EXCEPTION 'A game role and a show role were accepted together';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.save_dubbing_project_editor(
      v_admin, '1a000000-0000-4000-8000-000000563808', NULL, NULL,
      '{"content_id":563811003,"content_type":"video_game","language":"fr-FR","studio_id":null,"status":"draft"}', '[]',
      jsonb_build_array(jsonb_build_object('show_character_id', v_role, 'character_name', 'X', 'voice_actor_id', 563811101)));
    RAISE EXCEPTION 'A show role was accepted on a game';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$$;
ROLLBACK;
