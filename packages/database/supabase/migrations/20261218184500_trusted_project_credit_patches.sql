-- Trusted saves patch credit assignments, never project settings.
DO $migration$
DECLARE
  target regprocedure := 'public.save_dubbing_project_editor(uuid,uuid,bigint,timestamp without time zone,jsonb,jsonb,jsonb)'::regprocedure;
  definition text := pg_get_functiondef(target);
  replacement record;
BEGIN
  FOR replacement IN SELECT * FROM (VALUES
    ($old$OR v_project.status IS DISTINCT FROM v_status$old$,
     $new$OR (v_project.status IS DISTINCT FROM v_status
          AND NOT (v_project.status IS NULL AND v_status = 'validated'))$new$),
    ($old$status = v_status$old$,
     $new$status = CASE WHEN v_actor_metadata ->> 'role' = 'admin' THEN v_status ELSE project.status END$new$),
    ($old$ELSIF v_has_person THEN
      IF COALESCE(v_actor_metadata ->> 'role', '') <> 'admin' THEN
        RAISE EXCEPTION 'Removing a crew assignment requires an administrator' USING ERRCODE = '42501';
      END IF;$old$,
     $new$ELSIF v_has_person AND v_actor_metadata ->> 'role' = 'admin' THEN$new$)
  ) AS changes(old_text, new_text)
  LOOP
    IF length(definition) - length(replace(definition, replacement.old_text, ''))
       <> length(replacement.old_text) THEN
      RAISE EXCEPTION 'Unexpected controlled-save definition: %', replacement.old_text;
    END IF;
    definition := replace(definition, replacement.old_text, replacement.new_text);
  END LOOP;
  EXECUTE definition;
END
$migration$;
