BEGIN;

-- Reconstruct the prior schema only in this rolled-back migration fixture.
ALTER TABLE public.work ADD COLUMN IF NOT EXISTS character_name text;

DO $$
DECLARE
  v_movie bigint := private.resolve_media('movie', 991234572);
  v_show bigint := private.resolve_media('tv', 991234573);
  v_unrelated bigint := private.resolve_media('movie', 991234574);
  v_movie_role uuid;
  v_show_role uuid;
  v_ambiguous_role uuid;
  v_movie_source bigint;
  v_show_source bigint;
  v_movie_target bigint;
  v_show_target bigint;
  v_unrelated_project bigint;
  v_voice_id bigint;
  v_other_voice_id bigint;
  v_editor uuid := 'bdec115b-d393-484c-ab7f-c3b21ffed009';
BEGIN
  INSERT INTO auth.users (id) VALUES (v_editor);
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('Backfill', 'Fixture') RETURNING id INTO v_voice_id;
  INSERT INTO public.voice_actors (firstname, lastname) VALUES ('Other', 'Fixture') RETURNING id INTO v_other_voice_id;
  INSERT INTO public.movie_characters (media_id, tmdb_cast_id, name) VALUES (v_movie, 11, 'Movie role') RETURNING id INTO v_movie_role;
  INSERT INTO public.movie_characters (media_id, tmdb_cast_id, name) VALUES (v_movie, 12, 'Another role') RETURNING id INTO v_ambiguous_role;
  INSERT INTO public.show_characters (media_id, tmdb_credit_id, name)
    VALUES (v_show, '507f1f77bcf86cd799439011', 'Show role') RETURNING id INTO v_show_role;

  INSERT INTO public.dubbing_projects (media_id, language) VALUES (v_movie, 'fr-FR') RETURNING id INTO v_movie_source;
  INSERT INTO public.dubbing_projects (media_id, language) VALUES (v_show, 'fr-FR') RETURNING id INTO v_show_source;
  INSERT INTO public.dubbing_projects (media_id, language) VALUES (v_movie, 'fr-CA') RETURNING id INTO v_movie_target;
  INSERT INTO public.dubbing_projects (media_id, language) VALUES (v_show, 'fr-CA') RETURNING id INTO v_show_target;
  INSERT INTO public.dubbing_projects (media_id, language) VALUES (v_unrelated, 'fr-FR') RETURNING id INTO v_unrelated_project;

  INSERT INTO public.work (dubbing_project_id, voice_actor_id, actor_id, character_name, reviewed_status, movie_character_id)
  VALUES
    (v_movie_source, v_voice_id, 111, 'Translated Movie Role', 'accepted', v_movie_role),
    (v_movie_source, v_voice_id, 112, 'Ambiguous', 'accepted', v_movie_role),
    (v_movie_source, v_voice_id, 112, 'Ambiguous', 'accepted', v_ambiguous_role),
    (v_movie_target, v_other_voice_id, 111, 'Already linked', 'accepted', v_movie_role);
  INSERT INTO public.work (dubbing_project_id, voice_actor_id, actor_id, character_name, reviewed_status, show_character_id)
  VALUES (v_show_source, v_voice_id, 113, 'Show role', 'accepted', v_show_role);

  INSERT INTO public.work (dubbing_project_id, voice_actor_id, actor_id, character_name, performance, note, updated_by)
  VALUES
    (v_movie_target, v_voice_id, 111, 'translated movie role', 'dialogues', 'link movie here', v_editor),
    (v_show_target, v_voice_id, 113, 'Show role', 'chant', 'link show here', v_editor),
    (v_movie_target, v_voice_id, 112, 'Ambiguous', 'dialogues', 'hold ambiguous name', v_editor),
    (v_movie_target, v_voice_id, 114, 'Translated Movie Role', 'dialogues', 'hold different performer', v_editor),
    (v_unrelated_project, v_voice_id, 111, 'Translated Movie Role', 'dialogues', 'hold different title', v_editor),
    (v_movie_target, v_other_voice_id, 111, 'Translated Movie Role', 'dialogues', 'hold possible duplicate', v_editor);
END;
$$;

\ir ../supabase/migrations/20261205101432_backfill_verified_credit_roles.sql

DO $$
BEGIN
  IF (SELECT count(*) FROM private.credit_role_backfill_receipts AS receipt
      JOIN public.work AS work ON work.id = receipt.work_id
      WHERE work.note IN ('link movie here', 'link show here')
        AND receipt.linked_at = work.updated_at
        AND work.updated_by = 'bdec115b-d393-484c-ab7f-c3b21ffed009') <> 2
    OR NOT EXISTS (SELECT 1 FROM public.work JOIN public.movie_characters AS role ON role.id = work.movie_character_id
      WHERE work.note = 'link movie here' AND work.character_name = 'translated movie role' AND role.name = 'Movie role')
    OR NOT EXISTS (SELECT 1 FROM public.work JOIN public.show_characters AS role ON role.id = work.show_character_id
      WHERE work.note = 'link show here' AND work.performance = 'chant' AND role.name = 'Show role')
    OR EXISTS (SELECT 1 FROM public.work WHERE note LIKE 'hold %'
      AND num_nonnulls(movie_character_id, show_character_id, game_character_id) <> 0) THEN
    RAISE EXCEPTION 'Role backfill missed an exact match, modified curated text, or assigned an ambiguous credit';
  END IF;
END;
$$;

UPDATE public.work
SET movie_character_id = NULL
FROM private.credit_role_backfill_receipts AS receipt
WHERE work.note = 'link movie here' AND work.id = receipt.work_id
  AND work.movie_character_id = receipt.role_id AND work.updated_at = receipt.linked_at;

\ir ../supabase/migrations/20261205101432_backfill_verified_credit_roles.sql

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.work WHERE note = 'link movie here' AND movie_character_id IS NOT NULL) THEN
    RAISE EXCEPTION 'A migration replay undid the explicit recovery of a previously backfilled credit';
  END IF;
END;
$$;

ROLLBACK;
