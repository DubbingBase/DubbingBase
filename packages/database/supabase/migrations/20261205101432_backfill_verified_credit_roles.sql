-- Copy a role only when a reviewed credit for the same title, provider person
-- and saved label establishes an unambiguous mapping. Preserve all names and
-- other credit fields. Review game variants and unmatched labels separately.
--
-- To undo an individual link, clear the matching role column only if the
-- work still points to this role and updated_at equals the receipt's version.
-- Any subsequent editorial update should be reviewed before restoring it.
CREATE TABLE IF NOT EXISTS private.credit_role_backfill_receipts (
  work_id bigint PRIMARY KEY,
  media_kind text NOT NULL CHECK (media_kind IN ('movie', 'tv')),
  role_id uuid NOT NULL,
  linked_at timestamptz NOT NULL
);
REVOKE ALL ON private.credit_role_backfill_receipts FROM PUBLIC, anon, authenticated, service_role;

DO $$
BEGIN
  -- Serialize changes to credit identity for the duration of this migration.
  -- Fail rather than leaving a deployment waiting behind another cast writer.
  PERFORM set_config('lock_timeout', '5s', true);
  LOCK TABLE public.work IN EXCLUSIVE MODE;
  -- Preserve the latest editor. The normal trigger would replace updated_by
  -- with the migration session's auth.uid() rather than keeping attribution.
  ALTER TABLE public.work DISABLE TRIGGER set_updated_columns_work;

  WITH reviewed_links AS (
    SELECT project.media_id, 'movie' AS kind, source.actor_id,
      lower(btrim(source.character_name)) AS saved_name, role.id AS role_id
    FROM public.work AS source
    JOIN public.dubbing_projects AS project ON project.id = source.dubbing_project_id
    JOIN public.movie_characters AS role ON role.id = source.movie_character_id
      AND role.media_id = project.media_id
    WHERE source.reviewed_status = 'accepted' AND source.actor_id IS NOT NULL
      AND NULLIF(btrim(source.character_name), '') IS NOT NULL

    UNION

    SELECT project.media_id, 'tv', source.actor_id,
      lower(btrim(source.character_name)), role.id
    FROM public.work AS source
    JOIN public.dubbing_projects AS project ON project.id = source.dubbing_project_id
    JOIN public.show_characters AS role ON role.id = source.show_character_id
      AND role.media_id = project.media_id
    WHERE source.reviewed_status = 'accepted' AND source.actor_id IS NOT NULL
      AND NULLIF(btrim(source.character_name), '') IS NOT NULL
  ), matches AS (
    SELECT work.id, work.dubbing_project_id, work.voice_actor_id, reviewed_links.kind,
      (array_agg(reviewed_links.role_id))[1] AS role_id
    FROM public.work AS work
    JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
    JOIN reviewed_links ON reviewed_links.media_id = project.media_id
      AND reviewed_links.actor_id = work.actor_id
      AND reviewed_links.saved_name = lower(btrim(work.character_name))
    WHERE num_nonnulls(work.movie_character_id, work.show_character_id, work.game_character_id) = 0
      AND work.voice_actor_id IS NOT NULL
    GROUP BY work.id, work.dubbing_project_id, work.voice_actor_id, reviewed_links.kind
    HAVING count(*) = 1
  ), unique_targets AS (
    SELECT matches.*, count(*) OVER (
      PARTITION BY dubbing_project_id, voice_actor_id, kind, role_id
    ) AS source_count
    FROM matches
  ), backfilled AS (
    UPDATE public.work AS work
    SET movie_character_id = CASE WHEN target.kind = 'movie' THEN target.role_id END,
        show_character_id = CASE WHEN target.kind = 'tv' THEN target.role_id END,
        updated_at = clock_timestamp()
    FROM unique_targets AS target
    WHERE work.id = target.id AND target.source_count = 1
      AND NOT EXISTS (
        SELECT 1 FROM private.credit_role_backfill_receipts AS receipt WHERE receipt.work_id = work.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.work AS existing
        WHERE existing.dubbing_project_id = target.dubbing_project_id
          AND existing.voice_actor_id = target.voice_actor_id
          AND target.role_id IN (existing.movie_character_id, existing.show_character_id)
      )
    RETURNING work.id, target.kind, target.role_id, work.updated_at
  )
  INSERT INTO private.credit_role_backfill_receipts (work_id, media_kind, role_id, linked_at)
  SELECT id, kind, role_id, updated_at FROM backfilled
  ON CONFLICT (work_id) DO NOTHING;

  ALTER TABLE public.work ENABLE TRIGGER set_updated_columns_work;
END;
$$;
