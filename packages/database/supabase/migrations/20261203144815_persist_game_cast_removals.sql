-- Extend the current editor RPC so deleting a role uses its existing version checks,
-- transaction, and audit trail. The RPC signature and ordinary save payloads are unchanged.
DO $migration$
DECLARE
  v_definition TEXT := pg_get_functiondef(
    'public.save_dubbing_project_editor(uuid,uuid,bigint,timestamp,jsonb,jsonb,jsonb)'::regprocedure
  );
  v_patch RECORD;
BEGIN
  FOR v_patch IN
    SELECT * FROM (VALUES
      ($old$  v_before_cast JSONB;$old$,
       $new$  v_before_cast JSONB;
  v_removed_votes JSONB := '[]'::JSONB;$new$),
      ($old$'game_character_id', 'movie_character_id', 'show_character_id', 'voice_actor_id', 'performance', 'note', 'status'
         ]::TEXT[])
       )
       OR (item.value ? 'id' AND ($old$,
       $new$'game_character_id', 'movie_character_id', 'show_character_id', 'voice_actor_id', 'performance', 'note', 'status', 'remove'
         ]::TEXT[])
       )
       OR (item.value ? 'remove' AND (
         v_media_type <> 'video_game'
         OR p_project_id IS NULL
         OR item.value -> 'remove' IS DISTINCT FROM 'true'::JSONB
         OR NOT (item.value ? 'id')
         OR item.value - ARRAY['id', 'expected_updated_at', 'expected', 'remove']::TEXT[] <> '{}'::JSONB
       ))
       OR (item.value ? 'id' AND ($new$),
      ($old$  FOR v_item IN SELECT value FROM jsonb_array_elements(p_cast) AS cast_item(value)$old$,
       $new$  -- Remove rows first so the same save can add a replacement for a removed role.
  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_cast) WITH ORDINALITY AS cast_item(value, position)
    ORDER BY (value ? 'remove') DESC, position$new$),
      ($old$      UPDATE public.work AS work
      SET game_character_id = CASE$old$,
       $new$      IF v_item ? 'remove' THEN
        WITH removed_votes AS (
          DELETE FROM public.votes AS vote WHERE vote.work_id = v_work.id
          RETURNING vote.*
        )
        SELECT v_removed_votes || COALESCE(jsonb_agg(to_jsonb(vote) ORDER BY vote.id), '[]'::JSONB)
        INTO v_removed_votes
        FROM removed_votes AS vote;
        DELETE FROM public.work AS work WHERE work.id = v_work.id;
        CONTINUE;
      END IF;

      UPDATE public.work AS work
      SET game_character_id = CASE$new$),
      ($old$      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );$old$,
       $new$      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    ) || CASE WHEN v_removed_votes <> '[]'::JSONB
      THEN jsonb_build_object('removed_cast_votes', v_removed_votes)
      ELSE '{}'::JSONB
    END
  );$new$)
    ) AS patches(original, replacement)
  LOOP
    IF (length(v_definition) - length(replace(v_definition, v_patch.original, '')))
         / length(v_patch.original) <> 1 THEN
      RAISE EXCEPTION 'Unexpected save_dubbing_project_editor definition, review the cast removal migration';
    END IF;
    v_definition := replace(v_definition, v_patch.original, v_patch.replacement);
  END LOOP;

  EXECUTE v_definition;
END
$migration$;
