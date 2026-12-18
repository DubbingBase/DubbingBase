-- Amend only the existing audited, service-only save. Keep its ownership, grants,
-- locking order, stale-write checks, replay handling and administrative callers.
DO $migration$
DECLARE
  target regprocedure := 'public.save_dubbing_project_editor(uuid,uuid,bigint,timestamp without time zone,jsonb,jsonb,jsonb)'::regprocedure;
  definition text := pg_get_functiondef(target);
  before_change text;
  replacement record;
BEGIN
  FOR replacement IN SELECT * FROM (VALUES
    ($old$IF NOT FOUND OR COALESCE(v_actor_metadata ->> 'role', '') <> 'admin' THEN$old$,
     $new$IF NOT FOUND OR (COALESCE(v_actor_metadata ->> 'role', '') <> 'admin' AND (
        v_actor_metadata -> 'trusted' IS DISTINCT FROM 'true'::jsonb
        OR v_actor_metadata -> 'blocked' = 'true'::jsonb
        OR p_project_id IS NULL
      )) THEN$new$),
    ($old$'Only an administrator can save dubbing projects'$old$,
     $new$'This account cannot save this dubbing project'$new$),
    ($old$v_before_project := to_jsonb(v_project);$old$,
     $new$IF COALESCE(v_actor_metadata ->> 'role', '') <> 'admin' AND (
        v_project.language IS DISTINCT FROM v_language OR v_project.studio_id IS DISTINCT FROM v_studio_id
        OR v_project.status IS DISTINCT FROM v_status
      ) THEN
        RAISE EXCEPTION 'Editing project settings requires an administrator' USING ERRCODE = '42501';
      END IF;
      v_before_project := to_jsonb(v_project);$new$),
    ($old$DELETE FROM public.dubbing_project_crew AS crew WHERE crew.id = v_crew.id;$old$,
     $new$IF COALESCE(v_actor_metadata ->> 'role', '') <> 'admin' THEN
        RAISE EXCEPTION 'Removing a crew assignment requires an administrator' USING ERRCODE = '42501';
      END IF;
      DELETE FROM public.dubbing_project_crew AS crew WHERE crew.id = v_crew.id;$new$),
    ($old$IF v_item ? 'remove' THEN
        WITH removed_votes$old$,
     $new$IF COALESCE(v_actor_metadata ->> 'role', '') <> 'admin' AND (
        v_item ? 'remove' OR (v_work.voice_actor_id IS NOT NULL AND v_item -> 'voice_actor_id' = 'null'::jsonb)
      ) THEN
        RAISE EXCEPTION 'Removing a credit or its voice requires an administrator' USING ERRCODE = '42501';
      END IF;
      IF v_item ? 'remove' THEN
        WITH removed_votes$new$),
    ($old$status = CASE WHEN v_media_type IN ('audiobook', 'podcast', 'advertisement', 'toy')$old$,
     $new$status = CASE WHEN v_actor_metadata ->> 'role' = 'admin' AND v_media_type IN ('audiobook', 'podcast', 'advertisement', 'toy')$new$)
  ) AS changes(old_text,new_text)
  LOOP
    before_change := definition;
    definition := replace(definition, replacement.old_text, replacement.new_text);
    IF definition = before_change OR
       length(before_change) - length(replace(before_change,replacement.old_text,'')) <> length(replacement.old_text) THEN
      RAISE EXCEPTION 'Unexpected controlled-save definition: %', replacement.old_text;
    END IF;
  END LOOP;
  EXECUTE definition;
END
$migration$;
