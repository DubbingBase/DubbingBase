BEGIN;

-- Rehearse the additive migration against rows written before its bridge.
-- The sourced casting guard did not exist in this historical schema.
DROP TRIGGER guard_sourced_casting_role ON public.work;
DROP FUNCTION public.saved_credit_character_name(public.work);
DROP TRIGGER IF EXISTS sync_legacy_work_character_label ON public.work;
DROP TRIGGER IF EXISTS check_work_character_label_scope ON public.work;
DROP TRIGGER prevent_duplicate_work_assignment_trigger ON public.work;
ALTER TABLE public.work ADD COLUMN IF NOT EXISTS character_name text;
DROP FUNCTION IF EXISTS private.sync_legacy_work_character_label();
DROP FUNCTION private.resolve_work_character_label(bigint, text);
ALTER TABLE public.work DROP COLUMN character_label_id;
DROP TABLE public.media_role_labels;

DO $$
DECLARE
  v_movie bigint := private.resolve_media('movie', 991234576);
  v_podcast bigint := private.resolve_media('podcast', 991234577);
  v_film_project bigint;
  v_other_film_project bigint;
  v_podcast_project bigint;
  v_editor uuid := 'bdec115b-d393-484c-ab7f-c3b21ffed009';
BEGIN
  INSERT INTO auth.users (id) VALUES (v_editor);
  INSERT INTO public.dubbing_projects (media_id, language) VALUES (v_movie, 'fr-FR') RETURNING id INTO v_film_project;
  INSERT INTO public.dubbing_projects (media_id, language) VALUES (v_movie, 'fr-CA') RETURNING id INTO v_other_film_project;
  INSERT INTO public.dubbing_projects (media_id, language) VALUES (v_podcast, 'fr-FR') RETURNING id INTO v_podcast_project;
  INSERT INTO public.work (dubbing_project_id, actor_id, character_name, note, updated_by, updated_at)
  VALUES
    (v_film_project, 1, 'Le personnage', 'role label film', v_editor, '2026-12-01 10:00:00+00'),
    (v_other_film_project, 1, 'Le personnage', 'role label film other region', NULL, now()),
    (v_podcast_project, 1, 'Le personnage', 'role label podcast', NULL, now()),
    (v_podcast_project, 2, ' le personnage ', 'role label podcast variant', NULL, now()),
    (v_podcast_project, 1, NULL, 'role label absent', NULL, now());
END;
$$;

\ir ../supabase/migrations/20261205193728_normalize_credit_character_labels.sql

DO $$
DECLARE
  v_film_label bigint;
  v_podcast_label bigint;
BEGIN
  SELECT character_label_id INTO STRICT v_film_label FROM public.work WHERE note = 'role label film';
  SELECT character_label_id INTO STRICT v_podcast_label FROM public.work WHERE note = 'role label podcast';
  IF v_film_label IS NULL OR v_podcast_label IS NULL OR v_film_label = v_podcast_label
    OR (SELECT character_label_id FROM public.work WHERE note = 'role label film other region') IS DISTINCT FROM v_film_label
    OR (SELECT public.saved_credit_character_name(work) FROM public.work WHERE note = 'role label podcast variant')
      IS DISTINCT FROM ' le personnage '
    OR (SELECT character_label_id FROM public.work WHERE note = 'role label absent') IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM public.work WHERE note = 'role label film'
      AND updated_at = '2026-12-01 10:00:00+00' AND updated_by = 'bdec115b-d393-484c-ab7f-c3b21ffed009') THEN
    RAISE EXCEPTION 'Role label backfill changed the name, title scope, or attribution';
  END IF;

  UPDATE public.work SET character_name = 'Alias ajouté' WHERE note = 'role label film';
  IF (SELECT public.saved_credit_character_name(work) FROM public.work WHERE note = 'role label film') IS DISTINCT FROM 'Alias ajouté' THEN
    RAISE EXCEPTION 'Legacy updates are not mirrored into the role label';
  END IF;
  UPDATE public.work SET character_name = NULL WHERE note = 'role label film';
  IF (SELECT character_label_id FROM public.work WHERE note = 'role label film') IS NOT NULL THEN
    RAISE EXCEPTION 'Clearing a legacy label left an assigned role label';
  END IF;
END;
$$;

ROLLBACK;
